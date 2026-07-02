# ElderEase — Backend Architecture, API Contract & Project Roadmap

> **Approach:** API-First. No frontend code. All decisions below are locked before a single mobile screen is designed.  
> **Decisions captured from scoping:**
> - Pairing: Phone number lookup → request → accept
> - Cardinality: Many-to-many (siblings + multiple parents fully supported)
> - Simulated call delivery: In-app "incoming call" screen via FCM high-priority push (recommended — see §3)
> - Missed-medication alert target: All linked Children for that Parent
> - Recording TTL: 7 days
> - Auth: Phone number + OTP (SMS) → JWT (access + refresh)

---

## Table of Contents

1. [Tech Stack Decision](#1-tech-stack-decision)
2. [System Architecture Overview](#2-system-architecture-overview)
3. [Simulated Check-in Call — Recommended Delivery Strategy](#3-simulated-check-in-call--recommended-delivery-strategy)
4. [Database Schema](#4-database-schema)
5. [API Endpoint Contract](#5-api-endpoint-contract)
6. [Project Scaffolding](#6-project-scaffolding)
7. [Phased Project Roadmap](#7-phased-project-roadmap)

---

## 1. Tech Stack Decision

### Runtime & Framework
**NestJS (Node.js / TypeScript)**

| Criterion | Rationale |
|---|---|
| Decorator-based architecture | Maps cleanly to our module boundaries: Auth, Users, Relationships, Medications, Calls, Agora |
| Built-in DI container | Critical for testability — every service is injectable and mockable |
| First-class WebSocket support | `@nestjs/websockets` + Socket.IO for real-time missed-medication alerts |
| Guards & Interceptors | JWT auth guard, role guard (CHILD / PARENT), and request logging intercept at framework level |
| BullMQ integration | `@nestjs/bull` wraps BullMQ natively for our medication window jobs and simulated call jobs |

### Database
**PostgreSQL** (via Prisma ORM)

- Relational integrity is non-negotiable: a medication record **must** FK to a parent user; a relationship row **must** FK to both users. MongoDB's document model would fight this.
- Prisma gives us type-safe queries, auto-generated migrations, and a schema-as-source-of-truth.
- `ENUM` types for `role`, `relationship_status`, `medication_status`, `call_type` enforced at DB level.

### Caching & Job Queue
**Redis** (two logical purposes)
1. **BullMQ** — job queue for: medication window open/close jobs, simulated check-in call dispatch jobs, and recording TTL purge jobs.
2. **OTP store** — phone OTPs with 5-minute TTL stored as `otp:{phone}` keys (avoids polluting the main DB).

### Storage
**AWS S3** (two buckets)

| Bucket | Contents | Access |
|---|---|---|
| `elderease-voice-notes` | Pre-recorded check-in audio files uploaded by Children | Private; served via signed URLs (15-min expiry) |
| `elderease-call-recordings` | Agora Cloud Recording output files | Private; TTL purge enforced by our cron + S3 lifecycle rules as belt-and-suspenders |

### Real-time / Push
- **Firebase Cloud Messaging (FCM)** — high-priority push for: simulated call delivery, missed medication alerts, relationship request notifications.
- **Socket.IO (via NestJS WebSockets)** — real-time in-app alerts when the user is actively in the app (missed med banner, call incoming screen update).

### External Services
- **Twilio Verify** — OTP SMS delivery
- **Agora RTC SDK** (server-side token generation) — VoIP calls
- **Agora Cloud Recording REST API** — acquire / start / stop recording lifecycle
- **AWS SDK v3** — S3 operations + signed URL generation

---

## 2. System Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                        Mobile Clients                           │
│              (Child App)              (Parent App)              │
└────────────────────┬────────────────────────┬───────────────────┘
                     │ HTTPS + WSS             │ HTTPS + WSS
                     ▼                         ▼
┌─────────────────────────────────────────────────────────────────┐
│                    NestJS API Server                            │
│  ┌──────────┐ ┌──────────┐ ┌───────────┐ ┌─────────────────┐  │
│  │   Auth   │ │  Users/  │ │Medications│ │  Calls / Agora  │  │
│  │  Module  │ │  Rels    │ │  Module   │ │     Module      │  │
│  └──────────┘ └──────────┘ └───────────┘ └─────────────────┘  │
│  ┌──────────────────────────────────────────────────────────┐  │
│  │              BullMQ Workers (same process / separate)    │  │
│  │   MedWindowWorker │ SimCallWorker │ RecordingPurgeWorker  │  │
│  └──────────────────────────────────────────────────────────┘  │
└──────┬───────────────┬──────────────┬──────────────────────────┘
       │               │              │
       ▼               ▼              ▼
  PostgreSQL         Redis          AWS S3
  (Prisma)        (BullMQ +      (voice-notes +
                   OTP store)    call-recordings)
       │               
       │         ┌──────────────────────────┐
       │         │   External Services       │
       └────────►│  Twilio Verify (OTP SMS)  │
                 │  Agora RTC (token gen)     │
                 │  Agora Cloud Recording     │
                 │  FCM (push notifications)  │
                 └──────────────────────────┘
```

---

## 3. Simulated Check-in Call — Recommended Delivery Strategy

**Recommendation: FCM High-Priority Push → In-App "Incoming Call" Screen**

**Why not Twilio/actual phone call:**
- Requires purchasing and managing phone numbers per region (Nigeria numbers add complexity).
- Parents cannot interact and send responses back; it's one-way audio with no structured data capture.
- Cost scales with every scheduled call; FCM is effectively free at this scale.

**How it works:**

```
BullMQ SimCall Job fires
        │
        ▼
API fetches AudioRecord (pre-recorded voice note) → generates S3 signed URL (15 min)
        │
        ▼
FCM high-priority data push sent to Parent's device token
  payload: { type: "SIMULATED_CALL", audioUrl: "<signed_url>", childName: "...", checkInId: "..." }
        │
        ▼
Parent device wakes screen → renders "Incoming Check-in" UI → plays audio
        │
        ▼
Parent taps responses (e.g. "I'm fine" / "I need help") → POST /check-ins/:id/respond
        │
        ▼
API stores response → pushes real-time Socket.IO event to Child if online,
  or FCM notification: "Mom responded to your check-in: I'm fine ✓"
```

**Parent response capture** is the key differentiator over a raw phone call. Each check-in response is stored as a structured record linked to the `CheckIn` entity.

---

## 4. Database Schema

### Prisma Schema

```prisma
// prisma/schema.prisma

generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

// ─── ENUMS ───────────────────────────────────────────────────────

enum Role {
  CHILD
  PARENT
}

enum RelationshipStatus {
  PENDING   // Child sent request, awaiting Parent acceptance
  ACTIVE    // Accepted
  BLOCKED   // Either party blocked the other
}

enum MedicationStatus {
  PENDING   // Within the scheduled window, not yet taken
  DONE      // Parent marked as taken
  MISSED    // Grace period elapsed without DONE
}

enum CheckInStatus {
  SCHEDULED
  DELIVERED   // FCM push sent successfully
  RESPONDED
  FAILED      // FCM delivery failed
}

enum CallStatus {
  INITIATED
  ONGOING
  ENDED
  FAILED
}

enum RecordingStatus {
  RECORDING
  COMPLETED
  PURGED
}

// ─── USERS ───────────────────────────────────────────────────────

model User {
  id            String   @id @default(uuid())
  phoneNumber   String   @unique
  role          Role
  displayName   String
  avatarUrl     String?
  fcmToken      String?  // Device push token, updated on login
  isActive      Boolean  @default(true)
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt

  // Relationship edges (many-to-many via RelationshipMember)
  relationshipsAsChild  RelationshipMember[] @relation("ChildMember")
  relationshipsAsParent RelationshipMember[] @relation("ParentMember")

  // Authored content
  audioRecords  AudioRecord[]
  checkInsScheduled CheckIn[] @relation("CheckInScheduler")

  // Refresh tokens (one user, many devices)
  refreshTokens RefreshToken[]
}

// ─── RELATIONSHIPS ────────────────────────────────────────────────

// One Relationship row = one Child↔Parent pair
// Many-to-many is achieved via multiple RelationshipMember rows
model Relationship {
  id        String             @id @default(uuid())
  status    RelationshipStatus @default(PENDING)
  createdAt DateTime           @default(now())
  updatedAt DateTime           @updatedAt

  members   RelationshipMember[]
  medications Medication[]
  checkIns  CheckIn[]
  callSessions CallSession[]
}

model RelationshipMember {
  id             String       @id @default(uuid())
  relationshipId String
  userId         String
  role           Role         // The role this user plays IN this relationship
  isPrimary      Boolean      @default(false) // Future: designate primary contact

  relationship   Relationship @relation(fields: [relationshipId], references: [id], onDelete: Cascade)
  childUser      User         @relation("ChildMember",  fields: [userId], references: [id], onDelete: Cascade)
  parentUser     User         @relation("ParentMember", fields: [userId], references: [id], onDelete: Cascade)

  @@unique([relationshipId, userId]) // A user can only be in a relationship once
}

// ─── REFRESH TOKENS ──────────────────────────────────────────────

model RefreshToken {
  id        String   @id @default(uuid())
  userId    String
  tokenHash String   @unique // Store bcrypt hash, never raw token
  deviceId  String?  // Optional: tie to a specific device
  expiresAt DateTime
  revokedAt DateTime?
  createdAt DateTime @default(now())

  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
}

// ─── MEDICATIONS ─────────────────────────────────────────────────

model Medication {
  id             String   @id @default(uuid())
  relationshipId String
  createdByUserId String  // Child or Parent who created it
  name           String
  dosage         String   // e.g. "500mg"
  instructions   String?  // e.g. "Take with food"
  scheduledTime  String   // HH:MM in 24h, e.g. "08:00"
  gracePeriodMin Int      @default(30) // Minutes before PENDING → MISSED
  isActive       Boolean  @default(true)
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt

  relationship   Relationship @relation(fields: [relationshipId], references: [id], onDelete: Cascade)
  logs           MedicationLog[]
}

// One log per scheduled dose instance
model MedicationLog {
  id              String          @id @default(uuid())
  medicationId    String
  scheduledFor    DateTime        // Exact scheduled datetime for this dose
  status          MedicationStatus @default(PENDING)
  markedDoneAt    DateTime?
  markedDoneByUserId String?      // Parent or Child can mark done
  missedAlertSentAt DateTime?     // Timestamp of missed alert dispatch
  createdAt       DateTime        @default(now())
  updatedAt       DateTime        @updatedAt

  medication      Medication      @relation(fields: [medicationId], references: [id], onDelete: Cascade)

  @@unique([medicationId, scheduledFor]) // No duplicate logs per dose window
}

// ─── AUDIO RECORDS (pre-recorded check-in voice notes) ───────────

model AudioRecord {
  id              String   @id @default(uuid())
  uploadedByUserId String
  s3Key           String   @unique // e.g. "voice-notes/{userId}/{uuid}.m4a"
  durationSeconds Int?
  label           String?  // e.g. "Morning welfare check"
  createdAt       DateTime @default(now())

  uploadedBy      User     @relation(fields: [uploadedByUserId], references: [id])
  checkIns        CheckIn[]
}

// ─── CHECK-INS (simulated calls) ─────────────────────────────────

model CheckIn {
  id              String        @id @default(uuid())
  relationshipId  String
  scheduledById   String        // Always a Child
  audioRecordId   String
  scheduledFor    DateTime
  status          CheckInStatus @default(SCHEDULED)
  deliveredAt     DateTime?
  parentResponse  String?       // e.g. "FINE" | "NEED_HELP" | "NO_RESPONSE"
  respondedAt     DateTime?
  recurrenceRule  String?       // iCal RRULE string for recurring check-ins
  createdAt       DateTime      @default(now())
  updatedAt       DateTime      @updatedAt

  relationship    Relationship  @relation(fields: [relationshipId], references: [id])
  scheduledBy     User          @relation("CheckInScheduler", fields: [scheduledById], references: [id])
  audioRecord     AudioRecord   @relation(fields: [audioRecordId], references: [id])
}

// ─── CALL SESSIONS (Agora VoIP) ──────────────────────────────────

model CallSession {
  id              String        @id @default(uuid())
  relationshipId  String
  initiatedByUserId String
  agoraChannelName String       @unique // uuid generated per call
  status          CallStatus    @default(INITIATED)
  startedAt       DateTime?
  endedAt         DateTime?
  durationSeconds Int?
  createdAt       DateTime      @default(now())
  updatedAt       DateTime      @updatedAt

  relationship    Relationship  @relation(fields: [relationshipId], references: [id])
  recording       CallRecording?
}

// ─── CALL RECORDINGS ─────────────────────────────────────────────

model CallRecording {
  id              String          @id @default(uuid())
  callSessionId   String          @unique
  agoraResourceId String?         // From Agora acquire response
  agoraSid        String?         // From Agora start response
  s3Key           String?         // Populated via Agora webhook
  status          RecordingStatus @default(RECORDING)
  purgeAt         DateTime        // Computed: endedAt + 7 days
  purgedAt        DateTime?
  createdAt       DateTime        @default(now())
  updatedAt       DateTime        @updatedAt

  callSession     CallSession     @relation(fields: [callSessionId], references: [id], onDelete: Cascade)
}
```

### Entity-Relationship Summary

```
User ──< RelationshipMember >── Relationship
                                     │
                     ┌───────────────┼──────────────┬─────────────┐
                     │               │              │             │
                  Medication      CheckIn       CallSession  (future)
                     │               │              │
                MedicationLog   AudioRecord   CallRecording
```

---

## 5. API Endpoint Contract

**Base URL:** `https://api.elderease.com/v1`  
**Auth header:** `Authorization: Bearer <access_token>` (all routes marked 🔒)  
**Role guard:** Routes marked 👶 = CHILD only, 👴 = PARENT only, 🔒 = either role

---

### 5.1 Authentication

| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| `POST` | `/auth/otp/send` | Send OTP to phone number | Public |
| `POST` | `/auth/otp/verify` | Verify OTP → returns `accessToken` + `refreshToken` + user object | Public |
| `POST` | `/auth/token/refresh` | Exchange refresh token for new access token | Public |
| `POST` | `/auth/logout` | Revoke refresh token (current device) | 🔒 |
| `PUT`  | `/auth/fcm-token` | Update device FCM push token | 🔒 |

**POST /auth/otp/send**
```json
// Request
{ "phoneNumber": "+2348012345678" }

// Response 200
{ "message": "OTP sent", "expiresInSeconds": 300 }
```

**POST /auth/otp/verify**
```json
// Request
{
  "phoneNumber": "+2348012345678",
  "otp": "492817",
  "role": "CHILD",          // Required only on first verification (registration)
  "displayName": "Emeka"    // Required only on first verification
}

// Response 200
{
  "accessToken": "eyJ...",
  "refreshToken": "eyJ...",
  "user": { "id": "uuid", "phoneNumber": "+2348012345678", "role": "CHILD", "displayName": "Emeka" },
  "isNewUser": true
}
```

---

### 5.2 Users

| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| `GET`  | `/users/me` | Get own profile | 🔒 |
| `PUT`  | `/users/me` | Update display name, avatar | 🔒 |
| `GET`  | `/users/search?phone=+234...` | Look up a user by phone number (for pairing) | 👶 |

**GET /users/search** — Child uses this to find a Parent before sending a relationship request.
```json
// Response 200
{
  "user": { "id": "uuid", "displayName": "Mama Ngozi", "role": "PARENT", "avatarUrl": null }
}
// Response 404 if not found or user is not PARENT role
```

---

### 5.3 Relationships

| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| `POST` | `/relationships` | Child sends pairing request to a Parent | 👶 |
| `GET`  | `/relationships` | List all relationships for current user | 🔒 |
| `GET`  | `/relationships/:id` | Get relationship detail + members | 🔒 |
| `PUT`  | `/relationships/:id/accept` | Parent accepts a pending request | 👴 |
| `PUT`  | `/relationships/:id/block` | Either party blocks the relationship | 🔒 |
| `DELETE` | `/relationships/:id` | Remove/disconnect a relationship | 🔒 |

**POST /relationships**
```json
// Request (Child)
{ "parentUserId": "uuid-of-parent" }

// Response 201
{
  "relationship": {
    "id": "uuid",
    "status": "PENDING",
    "members": [
      { "userId": "child-uuid", "role": "CHILD" },
      { "userId": "parent-uuid", "role": "PARENT" }
    ]
  }
}
// Side effect: FCM notification sent to Parent's device
```

---

### 5.4 Medications

| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| `POST` | `/relationships/:relId/medications` | Create a medication schedule | 🔒 |
| `GET`  | `/relationships/:relId/medications` | List all medications for relationship | 🔒 |
| `GET`  | `/relationships/:relId/medications/:id` | Get single medication + recent logs | 🔒 |
| `PUT`  | `/relationships/:relId/medications/:id` | Update medication schedule | 🔒 |
| `DELETE` | `/relationships/:relId/medications/:id` | Soft-delete (sets `isActive: false`) | 🔒 |
| `GET`  | `/relationships/:relId/medications/logs` | Get all logs (filterable by date, status) | 🔒 |
| `PUT`  | `/medications/logs/:logId/done` | Parent (or Child) marks a dose as taken | 🔒 |

**POST /relationships/:relId/medications**
```json
// Request
{
  "name": "Lisinopril",
  "dosage": "10mg",
  "instructions": "Take with water in the morning",
  "scheduledTime": "08:00",
  "gracePeriodMin": 30
}

// Response 201
{
  "medication": { "id": "uuid", "name": "Lisinopril", "scheduledTime": "08:00", ... }
}
// Side effect: BullMQ repeatable job scheduled for daily 08:00 → 08:30 window
```

**PUT /medications/logs/:logId/done**
```json
// Request (no body required)
// Response 200
{ "log": { "id": "uuid", "status": "DONE", "markedDoneAt": "2025-01-15T08:14:00Z" } }
// Side effect: Cancels the pending BullMQ "missed" job for this log
```

---

### 5.5 Audio Records (Pre-recorded Check-in Voice Notes)

| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| `POST` | `/audio-records/upload-url` | Get a presigned S3 PUT URL for direct client upload | 👶 |
| `POST` | `/audio-records` | Register the uploaded file (confirm upload complete) | 👶 |
| `GET`  | `/audio-records` | List own audio records | 👶 |
| `GET`  | `/audio-records/:id/play-url` | Get a presigned S3 GET URL (15-min expiry) | 🔒 |
| `DELETE` | `/audio-records/:id` | Delete audio record + S3 object | 👶 |

**POST /audio-records/upload-url**
```json
// Request
{ "filename": "morning-check.m4a", "contentType": "audio/m4a", "durationSeconds": 12 }

// Response 200
{
  "uploadUrl": "https://s3.amazonaws.com/elderease-voice-notes/...",
  "s3Key": "voice-notes/child-uuid/uuid.m4a",
  "expiresInSeconds": 300
}
```

---

### 5.6 Check-ins (Simulated Calls)

| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| `POST` | `/relationships/:relId/check-ins` | Schedule a check-in (one-time or recurring) | 👶 |
| `GET`  | `/relationships/:relId/check-ins` | List check-ins (filter: upcoming, history) | 🔒 |
| `GET`  | `/relationships/:relId/check-ins/:id` | Get single check-in detail | 🔒 |
| `PUT`  | `/relationships/:relId/check-ins/:id` | Update schedule or audio | 👶 |
| `DELETE` | `/relationships/:relId/check-ins/:id` | Cancel check-in | 👶 |
| `POST` | `/check-ins/:id/respond` | Parent submits response to a delivered check-in | 👴 |

**POST /relationships/:relId/check-ins**
```json
// Request
{
  "audioRecordId": "uuid",
  "scheduledFor": "2025-01-16T08:00:00Z",
  "recurrenceRule": "FREQ=DAILY;BYHOUR=8;BYMINUTE=0"  // null for one-time
}

// Response 201
{ "checkIn": { "id": "uuid", "status": "SCHEDULED", "scheduledFor": "...", ... } }
// Side effect: BullMQ job queued to fire at scheduledFor
```

**POST /check-ins/:id/respond**
```json
// Request
{ "response": "FINE" }  // Enum: "FINE" | "NEED_HELP" | "CALL_ME"

// Response 200
{ "checkIn": { "id": "uuid", "status": "RESPONDED", "parentResponse": "FINE" } }
// Side effect: FCM + Socket.IO event sent to all linked Children
```

---

### 5.7 Call Sessions (Agora VoIP)

| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| `POST` | `/relationships/:relId/calls` | Initiate a call → returns Agora channel + token | 🔒 |
| `GET`  | `/relationships/:relId/calls` | List call history | 🔒 |
| `PUT`  | `/calls/:callId/end` | Mark call as ended | 🔒 |
| `POST` | `/calls/:callId/token` | Generate/refresh Agora RTC token for existing session | 🔒 |

**POST /relationships/:relId/calls**
```json
// Response 201
{
  "callSession": { "id": "uuid", "agoraChannelName": "ee-uuid", "status": "INITIATED" },
  "agoraToken": "006...",
  "agoraAppId": "your-agora-app-id",
  "uid": 12345
}
// Side effect: FCM high-priority push to the other party's device ("Incoming call from Emeka")
//              BullMQ job starts Agora Cloud Recording
```

---

### 5.8 Agora Webhooks

| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| `POST` | `/webhooks/agora/recording` | Agora Cloud Recording event sink | HMAC-signed |

**POST /webhooks/agora/recording**

Agora sends events; we handle `cloud_recording_file_infos` to capture the S3 key of the completed recording.

```json
// Agora payload (subset)
{
  "eventType": 32,                     // cloud_recording_file_infos
  "payload": {
    "sid": "agora-session-id",
    "fileList": [{ "fileName": "channel__uid__timestamp.m3u8", "trackType": "mixed" }]
  }
}

// Backend action:
// 1. Verify HMAC signature from Agora-Secret header
// 2. Match sid → CallRecording row
// 3. Update CallRecording: s3Key = fileList[0].fileName, status = COMPLETED
// 4. Set purgeAt = now() + 7 days
// 5. Queue BullMQ RecordingPurgeJob with delay of 7 days

// Response 200
{ "received": true }
```

---

### 5.9 Call Recordings

| Method | Route | Description | Auth |
|--------|-------|-------------|------|
| `GET`  | `/calls/:callId/recording` | Get recording metadata + presigned play URL | 🔒 |

**GET /calls/:callId/recording**
```json
// Response 200
{
  "recording": {
    "id": "uuid",
    "status": "COMPLETED",
    "playUrl": "https://s3.amazonaws.com/...",  // 15-min signed URL; null if PURGED
    "purgeAt": "2025-01-23T14:00:00Z"
  }
}
```

---

### Standard Error Response Shape

```json
{
  "statusCode": 400,
  "error": "Bad Request",
  "message": "gracePeriodMin must be a positive integer",
  "timestamp": "2025-01-16T08:00:00Z",
  "path": "/v1/relationships/uuid/medications"
}
```

---

## 6. Project Scaffolding

### Prerequisites

```bash
node --version   # v20+ (LTS)
npm --version    # v10+
psql --version   # PostgreSQL 15+
redis-cli ping   # Redis 7+
```

### Initialization Commands

```bash
# 1. Install NestJS CLI globally
npm install -g @nestjs/cli

# 2. Scaffold the project
nest new elderease-api --package-manager npm
cd elderease-api

# 3. Core NestJS dependencies
npm install \
  @nestjs/config \
  @nestjs/jwt \
  @nestjs/passport \
  @nestjs/platform-socket.io \
  @nestjs/websockets \
  @nestjs/bull \
  passport \
  passport-jwt \
  class-validator \
  class-transformer \
  helmet \
  bcrypt

# 4. Database (Prisma)
npm install prisma @prisma/client
npx prisma init

# 5. Queue & Cache
npm install bullmq ioredis

# 6. AWS S3
npm install @aws-sdk/client-s3 @aws-sdk/s3-request-presigner

# 7. Firebase Admin (FCM)
npm install firebase-admin

# 8. Agora token generation
npm install agora-token

# 9. HTTP client (Agora Cloud Recording REST calls)
npm install axios

# 10. Twilio (OTP)
npm install twilio

# 11. Dev dependencies
npm install --save-dev \
  @types/bcrypt \
  @types/passport-jwt \
  @types/multer

# 12. Generate Prisma client after writing schema
npx prisma generate

# 13. Run first migration
npx prisma migrate dev --name init
```

### Directory Structure

```
elderease-api/
├── prisma/
│   ├── schema.prisma            # Full schema from §4
│   └── migrations/              # Auto-generated migration files
│
├── src/
│   ├── main.ts                  # Bootstrap: Helmet, global pipes, CORS, WS adapter
│   ├── app.module.ts            # Root module — imports all feature modules
│   │
│   ├── config/
│   │   ├── app.config.ts        # Port, env, CORS origins
│   │   ├── database.config.ts   # DATABASE_URL
│   │   ├── jwt.config.ts        # Access/refresh secrets + expiry
│   │   ├── redis.config.ts      # Redis host/port
│   │   ├── s3.config.ts         # AWS region, bucket names, credentials
│   │   ├── agora.config.ts      # App ID, App Certificate, webhook secret
│   │   ├── firebase.config.ts   # Firebase service account path
│   │   └── twilio.config.ts     # Account SID, Auth Token, Verify SID
│   │
│   ├── common/
│   │   ├── decorators/
│   │   │   ├── current-user.decorator.ts   # Extract user from JWT payload
│   │   │   └── roles.decorator.ts          # @Roles(Role.CHILD)
│   │   ├── guards/
│   │   │   ├── jwt-auth.guard.ts
│   │   │   └── roles.guard.ts
│   │   ├── filters/
│   │   │   └── http-exception.filter.ts    # Standardised error shape
│   │   ├── interceptors/
│   │   │   └── logging.interceptor.ts
│   │   └── dto/
│   │       └── pagination.dto.ts
│   │
│   ├── prisma/
│   │   ├── prisma.module.ts     # Global PrismaModule
│   │   └── prisma.service.ts    # PrismaClient singleton + onModuleInit
│   │
│   ├── auth/
│   │   ├── auth.module.ts
│   │   ├── auth.controller.ts   # /auth/otp/send, /verify, /refresh, /logout
│   │   ├── auth.service.ts      # OTP logic, JWT sign/verify, refresh token rotation
│   │   ├── strategies/
│   │   │   └── jwt.strategy.ts  # Passport JWT strategy
│   │   └── dto/
│   │       ├── send-otp.dto.ts
│   │       └── verify-otp.dto.ts
│   │
│   ├── users/
│   │   ├── users.module.ts
│   │   ├── users.controller.ts  # /users/me, /users/search
│   │   ├── users.service.ts
│   │   └── dto/
│   │       └── update-user.dto.ts
│   │
│   ├── relationships/
│   │   ├── relationships.module.ts
│   │   ├── relationships.controller.ts
│   │   ├── relationships.service.ts
│   │   └── dto/
│   │       └── create-relationship.dto.ts
│   │
│   ├── medications/
│   │   ├── medications.module.ts
│   │   ├── medications.controller.ts
│   │   ├── medications.service.ts
│   │   ├── medication-scheduler.service.ts  # BullMQ job registration logic
│   │   ├── processors/
│   │   │   └── medication-window.processor.ts  # Worker: PENDING→MISSED transition
│   │   └── dto/
│   │       ├── create-medication.dto.ts
│   │       └── mark-done.dto.ts
│   │
│   ├── audio-records/
│   │   ├── audio-records.module.ts
│   │   ├── audio-records.controller.ts
│   │   ├── audio-records.service.ts
│   │   └── dto/
│   │       └── create-audio-record.dto.ts
│   │
│   ├── check-ins/
│   │   ├── check-ins.module.ts
│   │   ├── check-ins.controller.ts
│   │   ├── check-ins.service.ts
│   │   ├── processors/
│   │   │   └── simulated-call.processor.ts  # Worker: FCM dispatch + S3 signed URL
│   │   └── dto/
│   │       ├── create-check-in.dto.ts
│   │       └── respond-check-in.dto.ts
│   │
│   ├── calls/
│   │   ├── calls.module.ts
│   │   ├── calls.controller.ts
│   │   ├── calls.service.ts
│   │   ├── agora.service.ts           # Token gen + Cloud Recording REST API
│   │   ├── processors/
│   │   │   └── recording-purge.processor.ts  # Worker: S3 delete after TTL
│   │   └── dto/
│   │       └── create-call.dto.ts
│   │
│   ├── webhooks/
│   │   ├── webhooks.module.ts
│   │   ├── webhooks.controller.ts    # POST /webhooks/agora/recording
│   │   └── webhooks.service.ts       # HMAC verify + recording update logic
│   │
│   ├── notifications/
│   │   ├── notifications.module.ts
│   │   ├── fcm.service.ts            # Firebase Admin FCM wrapper
│   │   └── events.gateway.ts         # Socket.IO WebSocket gateway
│   │
│   └── storage/
│       ├── storage.module.ts
│       └── s3.service.ts             # Presigned URL gen, object delete, S3 client
│
├── test/
│   ├── auth.e2e-spec.ts
│   ├── medications.e2e-spec.ts
│   └── jest-e2e.json
│
├── .env                    # Never committed — use .env.example
├── .env.example
├── docker-compose.yml      # Local PostgreSQL + Redis
├── Dockerfile
├── .eslintrc.js
├── .prettierrc
└── package.json
```

### docker-compose.yml (Local Dev)

```yaml
version: '3.8'
services:
  postgres:
    image: postgres:15-alpine
    environment:
      POSTGRES_USER: elderease
      POSTGRES_PASSWORD: elderease_dev
      POSTGRES_DB: elderease_db
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data

  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"

volumes:
  pgdata:
```

### .env.example

```bash
# App
NODE_ENV=development
PORT=3000
CORS_ORIGINS=http://localhost:3001

# Database
DATABASE_URL="postgresql://elderease:elderease_dev@localhost:5432/elderease_db"

# Redis
REDIS_HOST=localhost
REDIS_PORT=6379

# JWT
JWT_ACCESS_SECRET=change_me_access
JWT_ACCESS_EXPIRY=15m
JWT_REFRESH_SECRET=change_me_refresh
JWT_REFRESH_EXPIRY=30d

# Twilio
TWILIO_ACCOUNT_SID=ACxxx
TWILIO_AUTH_TOKEN=xxx
TWILIO_VERIFY_SID=VAxx

# AWS S3
AWS_REGION=us-east-1
AWS_ACCESS_KEY_ID=xxx
AWS_SECRET_ACCESS_KEY=xxx
S3_VOICE_NOTES_BUCKET=elderease-voice-notes
S3_RECORDINGS_BUCKET=elderease-call-recordings

# Agora
AGORA_APP_ID=xxx
AGORA_APP_CERTIFICATE=xxx
AGORA_CUSTOMER_KEY=xxx
AGORA_CUSTOMER_SECRET=xxx
AGORA_WEBHOOK_SECRET=xxx
AGORA_RECORDING_REGION=0   # 0=US, 1=EU, 2=AP

# Firebase
FIREBASE_SERVICE_ACCOUNT_PATH=./firebase-service-account.json
```

---

## 7. Phased Project Roadmap

### Phase 0 — Foundation (Days 1–3)
**Goal:** Runnable server with database connectivity, nothing breaks, CI passes.

- [ ] Repo init, ESLint + Prettier config, Husky pre-commit hook
- [ ] `docker-compose.yml` for local Postgres + Redis
- [ ] `PrismaModule` global setup, `prisma.service.ts` with `onModuleInit`
- [ ] Write full `schema.prisma` (all models from §4)
- [ ] Run `prisma migrate dev --name init` — verify all tables created
- [ ] `ConfigModule` with validation (`@nestjs/config` + Joi schema)
- [ ] Global exception filter (standard error shape)
- [ ] Global `ValidationPipe` with `whitelist: true, forbidNonWhitelisted: true`
- [ ] Helmet, CORS middleware
- [ ] Health check endpoint: `GET /health`
- [ ] CI pipeline: lint → build → unit test skeleton

**Deliverable:** `GET /health` returns `200 OK`. Prisma schema fully migrated. Repo ready for feature branches.

---

### Phase 1 — Auth & User Identity (Days 4–8)
**Goal:** End-to-end phone OTP registration and JWT-based session management.

- [ ] `TwilioService` — `sendOtp(phone)` + `verifyOtp(phone, code)` wrappers
- [ ] OTP store in Redis: `SET otp:{phone} {code} EX 300`
- [ ] `POST /auth/otp/send` — rate limited (max 3/hour per phone via Redis counter)
- [ ] `POST /auth/otp/verify` — upsert User on first verify, issue access + refresh tokens
- [ ] Refresh token rotation: store `bcrypt(refreshToken)` in `RefreshToken` table
- [ ] `POST /auth/token/refresh` — validate, rotate, return new pair
- [ ] `POST /auth/logout` — revoke refresh token row
- [ ] `JwtStrategy` + `JwtAuthGuard` + `RolesGuard`
- [ ] `@CurrentUser()` decorator
- [ ] `GET /users/me`, `PUT /users/me`
- [ ] `GET /users/search?phone=` (CHILD only, returns PARENT users)
- [ ] `PUT /auth/fcm-token` — update `fcmToken` on User
- [ ] Unit tests: auth service OTP flow, token rotation, guard behaviour

**Deliverable:** Postman collection for all auth + user routes. Fully working JWT lifecycle with OTP.

---

### Phase 2 — Relationships & Pairing (Days 9–12)
**Goal:** Children can find Parents and establish verified relationships.

- [ ] `POST /relationships` — create with `PENDING` status, write both `RelationshipMember` rows
- [ ] `FcmService` — `sendToUser(userId, payload)` wrapper (fetches `fcmToken` from DB)
- [ ] On relationship create: FCM notification to Parent ("Emeka wants to connect with you")
- [ ] `PUT /relationships/:id/accept` — PARENT only, sets status to `ACTIVE`
- [ ] `PUT /relationships/:id/block`, `DELETE /relationships/:id`
- [ ] `GET /relationships` — list with member details, eager-loaded
- [ ] Relationship membership guard: inject and verify caller is a member of `relId` on every scoped route
- [ ] Unit tests: relationship service, membership guard

**Deliverable:** Two test accounts (one CHILD, one PARENT) paired via API. Relationship guard enforced on all `/relationships/:relId/*` sub-routes.

---

### Phase 3 — Medications & Missed-Alert Engine (Days 13–20)
**Goal:** Full medication CRUD with a reliable, fault-tolerant miss-detection job system.

- [ ] `BullModule` configured with Redis connection
- [ ] `POST /relationships/:relId/medications` — creates `Medication` row
- [ ] `MedicationSchedulerService.scheduleDailyJobs(medication)`:
  - Registers a BullMQ **repeatable job** using cron expression derived from `scheduledTime`
  - Job creates a `MedicationLog` with `status: PENDING` and `scheduledFor` = today's datetime
  - Delays a second "missed check" job by `gracePeriodMin` minutes
- [ ] `MedicationWindowProcessor`:
  - On window-open job: create `MedicationLog` row
  - On missed-check job: if log still `PENDING` → set `MISSED`, query all linked Children via `RelationshipMember`, fan-out FCM + Socket.IO alert to each
- [ ] `PUT /medications/logs/:logId/done` — set `DONE`, cancel the pending missed-check BullMQ job by job ID
- [ ] `GET /relationships/:relId/medications/logs` — filterable by date range and status
- [ ] `PUT /relationships/:relId/medications/:id` — update schedule, cancel old repeatable job, register new one
- [ ] `DELETE /relationships/:relId/medications/:id` — soft delete, cancel repeatable job
- [ ] `EventsGateway` (Socket.IO) — authenticated WS connection, emit `medication:missed` event to room `user:{childId}`
- [ ] Integration tests: full medication window lifecycle (mock time, verify MISSED transition and alert dispatch)

**Deliverable:** Medications fire on schedule. Miss detection triggers alerts to all linked Children within `gracePeriodMin + 30 seconds`. Socket.IO gateway live.

---

### Phase 4 — Audio Records & Simulated Check-ins (Days 21–27)
**Goal:** Children upload voice notes and schedule recurring welfare check-ins to Parents.

- [ ] `S3Service` — `getPresignedPutUrl()`, `getPresignedGetUrl()`, `deleteObject()`
- [ ] `POST /audio-records/upload-url` — generate S3 PUT presigned URL (5 min expiry)
- [ ] `POST /audio-records` — register completed upload, store `AudioRecord` row
- [ ] `GET /audio-records/:id/play-url` — generate GET presigned URL (15 min expiry)
- [ ] `DELETE /audio-records/:id` — delete row + S3 object
- [ ] `POST /relationships/:relId/check-ins` — schedule `CheckIn`, queue BullMQ job at `scheduledFor`
  - If `recurrenceRule` present: register as repeatable job using iCal RRULE
- [ ] `SimulatedCallProcessor`:
  - Fetch `CheckIn` + `AudioRecord`
  - Generate 15-min presigned GET URL for audio
  - Send FCM high-priority data push to Parent: `{ type: "SIMULATED_CALL", audioUrl, checkInId, childName }`
  - Update `CheckIn.status = DELIVERED`
- [ ] `POST /check-ins/:id/respond` — PARENT only, store response, emit Socket.IO + FCM to all linked Children
- [ ] `GET /relationships/:relId/check-ins` — list with filter: `upcoming | history`
- [ ] Unit tests: SimulatedCallProcessor, recurrence scheduling

**Deliverable:** End-to-end simulated check-in: Child schedules → Parent receives FCM → Parent responds → Child notified.

---

### Phase 5 — Agora VoIP, Cloud Recording & TTL Purge (Days 28–38)
**Goal:** Real-time voice/video calls between Child and Parent with recorded history and auto-purge.

- [ ] `AgoraService.generateRtcToken(channelName, uid, role)` — using `agora-token` npm package
- [ ] `POST /relationships/:relId/calls`:
  - Create `CallSession` row (`agoraChannelName = "ee-" + uuid`)
  - Generate Agora RTC token for initiator
  - FCM push to recipient: `{ type: "INCOMING_CALL", channelName, callId }`
  - Call `AgoraService.acquireRecording(channelName)` → Agora REST `/acquire`
  - Call `AgoraService.startRecording(resourceId, channelName)` → Agora REST `/start`
  - Create `CallRecording` row: `{ status: RECORDING, agoraResourceId, agoraSid }`
- [ ] `POST /calls/:callId/token` — generate RTC token for recipient joining
- [ ] `PUT /calls/:callId/end`:
  - Set `CallSession.status = ENDED`, compute `durationSeconds`
  - Call `AgoraService.stopRecording(resourceId, sid, channelName)` → Agora REST `/stop`
- [ ] `POST /webhooks/agora/recording`:
  - Verify HMAC-SHA1 signature: `X-Agora-Signature` header vs `AGORA_WEBHOOK_SECRET`
  - Handle `eventType 32` (file infos): update `CallRecording.s3Key`, set `status = COMPLETED`
  - Set `purgeAt = now() + 7 days`
  - Queue `RecordingPurgeJob` with BullMQ `delay = 7 * 24 * 60 * 60 * 1000`
- [ ] `RecordingPurgeProcessor`:
  - On job fire: `S3Service.deleteObject(s3Key)` on recordings bucket
  - Update `CallRecording.status = PURGED`, set `purgedAt`
- [ ] `GET /calls/:callId/recording` — return metadata + presigned URL (null if PURGED)
- [ ] Belt-and-suspenders: also configure S3 lifecycle rule on `elderease-call-recordings` bucket: `Expiration: Days: 8` (one day buffer after our app-level purge)
- [ ] Integration tests: Agora webhook handler (mock payload), purge job dispatch

**Deliverable:** Full call lifecycle working. Recordings stored, accessible via signed URL, and auto-purged at day 7.

---

### Phase 6 — Hardening, Security & Production Readiness (Days 39–45)
**Goal:** Production-grade security, observability, and deployment configuration.

- [ ] Rate limiting: `@nestjs/throttler` — global 100 req/min, stricter on `/auth/*` (10 req/min)
- [ ] Request ID middleware (trace every request through logs)
- [ ] Structured logging: `winston` with JSON format, correlation IDs
- [ ] Prisma query logging for slow queries (>500ms)
- [ ] BullMQ dead-letter queue + alerting on job failures
- [ ] Refresh token absolute expiry + device limit (max 5 active refresh tokens per user)
- [ ] Webhook IP allowlist for Agora (Agora publishes their callback IP ranges)
- [ ] S3 bucket policies: block all public access, enforce HTTPS only
- [ ] Dockerfile multi-stage build (builder → runner, non-root user)
- [ ] Environment-specific config validation on startup (fail fast if `AGORA_APP_ID` missing)
- [ ] Full e2e test suite covering all critical paths
- [ ] Postman collection export (all routes, pre-request auth scripts)
- [ ] API versioning strategy documented (current: `/v1`, path-based)

**Deliverable:** Dockerised API passing full e2e suite. Deployment-ready with documented environment variables and infrastructure requirements.