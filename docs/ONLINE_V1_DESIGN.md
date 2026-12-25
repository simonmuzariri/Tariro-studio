# Tariro Online, version 1: design

8 December 2026; built 9 December 2026 (§10). **Status: built and tested on this machine. Nothing is hosted until hosting is decided** (audit report §9).

Tariro Online is the Tariro Studio app in a web browser, backed by a Tariro server. On top of the app it adds:
- accounts with roles;
- schools;
- classes, with invitations;
- projects kept online;
- a forum for sharing projects;
- live classes, where students watch the teacher's work as it happens (with video and voice);
- a code agent (Claude) that helps learners with their blocks and code.

Decisions made by Omorfo Tech Labs (8 December 2026):

1. **The code agent runs on Claude**, called from the server with a key kept on the server.
2. **Student accounts** are self-made with an age check, and can also be made by schools and educators. Under-13s need a class code to finish signing up.
3. **Live classes** mirror the teacher's work as it happens, and also carry video and voice.
4. **Tinkercad's classes** were studied from public pages only, for patterns.

---

## 1. What Tinkercad Classrooms does (public pages, REA)

Observed with REA `capture_browser_scenario` on tinkercad.com (no sign-in):
- the teachers page, evidence `ev_dd6e0e37…`;
- the help pages "Tinkercad Classrooms" (`ev_a799f54c…`), "Onboarding students" and "Moderating students" (`ev_f02922e3…`, steps 1 and 7).

**Observed:**
- Students join a class with a **class code** (9 characters, shown large for a projector) or a **class link**. A teacher can **generate a new code** if it leaks.
- **Three kinds of student:**
  - **Class seats:** the teacher creates a login; the student signs in with it and the class code. No email is needed. A seat belongs to its class only.
  - **Accounts** for 13+ (or the national minimum age).
  - **Child accounts** for under-13s.
- For children signing in the first time, no name or email is collected: they get a random username, and the teacher can set a display name.
- Teachers **create classes**, **assign class activities**, and **review student work in a class gallery** on a class dashboard.
- **Moderation tab:**
  - shows recent student activity, including reactions to others' designs;
  - **Ban** hides a design from the public and from its maker, and only teachers can lift it;
  - teachers see a design's **version history** and can restore a version as a copy.
- Teachers can **suspend** under-13 students: they can sign in but not use the app.
- The topic list also covers **co-teachers**, **Safe Mode**, and removing and deleting students. Those pages were not read (the co-teacher page did not render in the capture).

**Not observed:** any live teaching feature (a teacher's work streamed to students). None is listed among the classroom help topics. That is a bounded search of the topic list, not proof Tinkercad has none. Tariro's live classes are therefore designed from the brief, not copied.

Tariro takes these **patterns** (codes and links, seats without email, the age split, a moderation view, version history, suspension). It does not take Tinkercad's design, text or branding.

---

## 2. Accounts and roles

| Role | Signs up | Can |
|---|---|---|
| **Student** | self (with date of birth), or made by an educator or school as a **seat** | make and save projects, join classes, use the code agent (within limits), post in the forum (13+ only), share projects to their classes |
| **Educator** | self (13+ and an adult: 18+) | everything a student can, plus create classes, invite and add students, make seats, run live classes, moderate their classes, see their students' agent use; join a school |
| **School** | self, then **approved by a platform admin** (so no one poses as a school) | manage the school's educators (approve join requests), make seats in bulk, see the school's classes |
| Moderator / admin (platform) | made by an admin | the forum and reports; approving schools |

**Children (under 13):**
- **What is stored:** date of birth (to work out age), a username, and a display name. No email; nothing else.
- **Signing up:** a child cannot finish sign-up without a class code. That attaches a responsible educator, who gets the child-account rules below.
- **Seats:** made by an educator or school, with a generated login code. No date of birth or email is collected.
- **Forum:** under-13s cannot post or comment there. They share projects only to their classes.
- **Educator controls:** the educator can rename a child's display name, suspend a child, and remove a child from a class.

Passwords are hashed with scrypt; sessions are bearer tokens kept only as SHA-256 hashes; failed sign-ins are rate-limited. All of this is reused from the parts library server.

## 3. Schools and classes

- A **school** has a join code. An educator asks to join with it, and the school approves.
- A **class** belongs to an educator, and optionally to a school.
  - **Co-teachers:** other educators can be added.
  - **Code:** a 9-character class code and link; the teacher can make a new code if it leaks.
  - **Invitations:** the teacher invites signed-up students by username, and the student accepts.
  - **Joining by code:** a student enters the code. Under 13: allowed, and it completes their sign-up.
  - **Seats:** the teacher makes seats, each with a login code.
- **The class page:**
  - **roster:** kind (account, child, seat), last active, actions (rename, suspend, remove);
  - **class gallery:** projects shared to the class;
  - **moderation:** recent activity, with hide or restore for each item;
  - **Go live;**
  - **agent use** by the class's students.

## 4. Projects online

- A user's projects are kept on the server as the same `.tsp` files the app already makes, with a version on each save.
- Teachers can see the version history of their students' projects, as Tinkercad does.
- A project can be **shared**:
  - to a class gallery;
  - to the forum (13+);
  - by **copying** another's shared project into your own.

## 5. Forum

- **Structure:** categories (Show your project, Help, Ideas, Teachers' room, the last for educators only); topics; replies.
- **Projects:** a topic can carry a shared project. Readers open it and can copy it into their own projects.
- **Who can write:** 13+ and educators. Under-13s can read and copy, but not write.
- **Safety:**
  - **reports** go to platform moderators, who hide content and can suspend accounts;
  - edits stay within a time window;
  - every action is in the audit log.

## 6. Live classes

- **Starting:** the teacher presses **Go live** on a class. Its students see a **Join live class** banner.
- **The mirror:**
  - The teacher's app sends small updates over a WebSocket: the project (blocks workspace, code, workbench, stage), the environment and tab in use, and the pointer position.
  - Students' apps apply them to a **read-only view of the teacher's project**, beside their own.
  - A student can **copy the teacher's project** into their own work at any time.
  - A student who joins late gets the full project first, then the updates.
- **Video and voice:**
  - WebRTC from the teacher to each student (the teacher's camera or screen, and microphone).
  - The server only relays the setup messages; media goes directly between browsers. This suits a class of up to about 30 on a normal connection. Bigger classes need a media server (an SFU such as LiveKit) and a TURN relay, which are hosting decisions.
  - Students' cameras and microphones are not used in v1.
  - **Hand up:** a student can raise a hand, which shows on the teacher's roster.
- **Who can join:** only the class's teachers and enrolled students. The server checks membership on every message.

## 7. The code agent (Claude)

- **What it does:** it helps with the project that is open. It answers questions, explains blocks and code, finds problems, and proposes changes. A proposal is shown as a **change the learner reviews and applies**, never applied silently.
- **How it works:**
  - The app sends the project's blocks or code, the board, and any problems with the question.
  - The server calls Claude with tools that return structured proposals (blocks JSON for the workspace, or code text), so nothing runs on the server.
  - The app validates a proposal like any other edit, so wrong blocks are refused, and applies it on the learner's yes.
- **Limits:**
  - a daily number of requests for each student (set per class by the educator) and for each account;
  - a size limit on each request;
  - no images in v1.
- **Privacy:**
  - only the open project and the question go to Claude, never names, dates of birth or class data;
  - prompts and replies are kept 30 days for the class's educator to review, then deleted.
- **Off switch:** with no key set on the server, the agent says it is not set up. An educator can turn it off for a class.

## 8. How it is built

- **Server:** the shared parts library server grows into the Tariro server (`packages/server`). It is still Node and SQLite.
  - **New dependency:** `ws`, the WebSocket library already in the repository's dependency tree.
  - **Claude:** called over HTTPS with the key from `ANTHROPIC_API_KEY` (server side only).
  - **One origin:** the server also serves the web build (`packages/app/out/web`), so the browser app and its API share one origin.
- **App:** the existing web build with an **online layer** when it is served by a Tariro server:
  - sign in and sign up;
  - a **Dashboard** (my projects, my classes, forum);
  - the class page;
  - the forum;
  - the live class;
  - an **Agent** panel beside the editor.

  The desktop app is unchanged.
- **Tests:** server integration tests on a local instance, and browser tests of each flow at desktop and phone sizes.

## 9. Not in v1

- Email (and with it, password reset by email: an admin or educator resets for now).
- Google sign-in.
- Assignments with marking.
- Badges.
- Recording live classes.
- Students' cameras and microphones.
- A media server for large live classes.
- The agent editing the workbench (v1: blocks and code).
- Hosting: nothing is deployed until hosting is decided.

---

## 10. As built (9 December 2026)

### Where it is

| Part | Files |
|---|---|
| Data: profiles, schools, classes, seats, projects and versions, gallery, forum, agent use | `packages/server/src/online.ts` (its own tables in the same SQLite file as the parts library) |
| HTTP API | `packages/server/src/onlineRoutes.ts` (`createTariroServer`) |
| Live classes (WebSocket `/api/live`) | `packages/server/src/live.ts`; `ws` types in `src/ws.d.ts` |
| Code agent (Claude) | `packages/server/src/agent.ts` |
| The web build served at `/` | `packages/server/src/server.ts` (`webRoot`) |
| App: sign-in, dashboard, class page, forum, school, moderation | `packages/app/src/renderer/src/online/OnlinePanel.tsx` |
| App: code agent panel | `online/AgentPanel.tsx` |
| App: live class (teacher bar, student view, WebRTC) | `online/lesson.ts`, `online/LiveBar.tsx` |

The online layer appears only when the web app is served by a Tariro server (`/api/health` says `online: true`). The desktop app and the Android app are unchanged.

### Running it

```
npm run build -w @tariro-studio/server
npm run build:web -w @tariro-studio/app
TARIRO_WEB_ROOT=packages/app/out/web node packages/server/dist/cli.js serve
```

- It listens on `127.0.0.1:8787` unless `HOST` and `PORT` say otherwise.
- `tariro-server add-account NAME admin` makes a platform admin; `tariro-server approve-school NAME` approves a school.
- Class links are `/?class=CODE`: they open sign-up (or Classes) with the code filled in.

### Decisions made while building

- **The code agent** uses `claude-opus-5-5` through the official SDK (`@anthropic-ai/sdk`). Settings: effort `medium`, server-side refusal fallback, and a cached system prompt. It has two strict tools, `propose_blocks` and `propose_code`; nothing it proposes runs on the server. In the app, a proposal is checked before the learner can apply it: its block types must exist, it must load into a hidden workspace, and it must match the project's language. Applied changes are unsaved work.
- **What goes to Claude** is only the board, the mode, the blocks or code, the problems, and the question (a test checks that no name, class, school or date of birth is sent). Each request is limited to 60,000 characters of project and 2,000 of question.
- **Daily limits:**
  - a student with no class: 20 questions;
  - a student in classes: the smallest limit among their classes;
  - an educator: 100.

  If any of a student's classes has the agent turned off, it is off for that student.
- **Teachers suspend** only under-13s and seats. Older students are reported to the platform's moderators. A suspended account is signed out at once, and a removed student is dropped from a live class on their next message.
- **The live mirror** sends the project's top-level fields, leaving out datasets and trained models. It sends the whole project on going live, then only the fields that changed, at most four times a second. The pointer is sent in workspace coordinates on the blocks, so it lands on the same block in each student's read-only view.
- **Video and voice:**
  - The teacher's camera (or screen) and microphone go to each student over WebRTC.
  - No outside STUN or TURN server is configured, so video works where the browsers reach each other directly: the same network, or this machine. Across the internet, video needs a TURN relay, which is part of the hosting decision.
  - The mirror, the pointer and raised hands go through the server and work anywhere.
- **Project versions:** each project keeps its newest 30. A learner can keep 500 projects online, each up to 20 MB.

### Tested

- **Server integration tests** (`packages/server/test/online.test.ts`, 23 tests) cover:
  - the age rules: educators must be adults, under-13s need a class code, and no email column exists;
  - school approval and joining;
  - class codes, invitations, seats, co-teachers, suspension and removal;
  - projects, versions, the gallery and its hiding, copying;
  - the forum's age rule, reports and moderation;
  - the code agent: proposals, privacy, limits, the off switch, size limits, and working with no key;
  - the live class: mirror, late joiners, hands, WebRTC relay, membership checked on each message, outsiders refused;
  - the static web build, including a path traversal attempt.
- **A browser run** (`scripts/online-v1-flow.mjs`) uses two browsers and a phone-size window.
  - A teacher signs up, creates a class and goes live.
  - A 10-year-old signs up through the class link.
  - The student sees the teacher's blocks change, and the pointer. They raise a hand, which the teacher sees. They get 640×360 video with an audio track, copy the teacher's project, and ask the code agent, applying its proposal. They save online, and can read but not reply in the forum.
  - The teacher sees the question in the class's agent log.
  - Nothing overflowed and there were no page errors.

### Not done yet (needs a decision or the network)

- **Claude SDK:** `@anthropic-ai/sdk` is not installed, because this machine installs offline. On the server that hosts Tariro Online, run `npm install @anthropic-ai/sdk -w @tariro-studio/server` and set `ANTHROPIC_API_KEY`. Until then the agent says it is not set up. The tests use a stand-in for Claude, so no real Claude call has been made yet.
- **Hosting** (domain, HTTPS, where the database lives, backups) and a **TURN relay** for video across networks.
- **Email and password reset by email:** not in v1. An admin resets passwords with `tariro-server set-password`.
- **Deleting an account** (`packages/server/src/deletion.ts`): people do it themselves on the account page or under My projects; teachers do it for seats and children in their classes. For a request by email, `tariro-server delete-account NAME` lists what would go, and `tariro-server delete-account NAME yes` deletes it.
- **Privacy notice and terms** for children's accounts, reviewed for each country where schools sign up, before real learners use it.
