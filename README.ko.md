![ThisCodex — Tofu](assets/readme-banner.png)

# ThisCodex (한국어)

> **Claude Code + Codex CLI 멀티 에이전트 봇**을 **디스코드**로 운영하고, **옵시디언 볼트(Obsidian vault, 노트 저장소)**의 폴더·메모리 규칙과 연결하는 재현 가능한 세팅 모음.
>
> **역할 경계**: ThisCodex = Codex 쪽 봇 하네스 운영 번들. 범용 지식관리 제품은 [knowledge-manager](https://github.com/treylom/knowledge-manager), 플러그인 설치 창구는 [tofukyung-plugins](https://github.com/treylom/tofukyung-plugins)가 정본입니다. **규칙 원본**: 규칙 본문은 이 저장소의 `rules/` 폴더에 있고, 메인테이너가 여기서 갱신합니다. [SlackMod](https://github.com/treylom/slackmod)(`rules/codex/`)에도 사본이 있지만 이 판보다 오래되었을 수 있습니다. 최신 소식과 관련 저장소 안내도 그곳에서 먼저 갱신합니다.
>
> 🇺🇸 [English README](./README.md) · 📘 [Setup](docs/SETUP.md) · 🌱 [초보자 설치](docs/SETUP-BEGINNER.md) · ✅ [봇 건강검진 체크리스트](docs/bot-checkup-checklist.md) — 만든 봇이 적어둔 대로 움직이는지 7항 자가 점검(월 1회 권장) · 함께 쓰는 런타임: [ThisCode](https://github.com/treylom/ThisCode) (Claude Code 쪽) · 📖 [시작 안내서 (한국어 PDF, 초보자, 14p)](docs/getting-started/ThisCode-ThisCodex-getting-started.pdf) · 본 레포 = **Codex 쪽** + 두 런타임 공통 규칙.

## 설치: tofukyung-plugins 마켓

```bash
# Claude Code (대화창 안에서)
/plugin marketplace add treylom/tofukyung-plugins
/plugin install thiscodex@tofukyung-plugins

# Codex CLI (터미널에서)
codex plugin marketplace add treylom/tofukyung-plugins
codex plugin add thiscodex@tofukyung-plugins
```

Claude Code 는 외부 마켓의 자동 업데이트가 처음에는 꺼져 있습니다. 켜 두시길 권합니다: /plugin → Marketplaces → tofukyung-plugins → Turn on auto-update. 이 마켓에서 설치한 플러그인에 모두 적용됩니다.

플러그인만 들어갑니다. 봇 설정까지 하려면 아래 `npx github:treylom/ThisCodex init` 을 실행하세요. 지금 Codex 판에서 이 플러그인의 스킬이 실제로 불러와지는지는 확인하지 못했습니다. 안 되면 `init` 이나 스킬 폴더 복사를 쓰세요.

전에 이 저장소의 마켓으로 설치했고 옮기려면: `claude plugin uninstall thiscodex@thiscodex --keep-data` (Codex: `codex plugin remove thiscodex@thiscodex`) 뒤 위처럼 설치하세요.

## AI에게 설치 맡기기

Claude Code 또는 Codex에 그대로 붙여 넣으세요:

```text
https://github.com/treylom/ThisCodex 에 있는 설치 파일을 따라 단계별로 설치해줘. README.ko.md부터 읽고 안내형 `thiscodex init`을 실행한 뒤, 첫 질문으로 자동/수동을 물어봐. 자동 모드에서는 복구 가능한 단계를 실제로 한 번 시도하고 결과를 기록한 뒤에만 나에게 넘겨. 브라우저는 완료·이름 있는 보안 관문·기록된 도구 실패 중 하나까지 같은 provider를 사용해. 자격증명·보안 승인·시스템 변경은 내게 확인하고, 마지막에는 `thiscodex doctor` 또는 문서의 검증 명령까지 실행해줘.
```

![ThisCodex 핵심 그림 — 구조화된 옵시디언 볼트, 작업 디렉토리별 적합한 봇, 디스코드로 운영, 봇끼리 협업](assets/core-mental-model.png)

> **처음 오셨나요?** 이 그림 한 장이 핵심입니다 — **구조화된 옵시디언 볼트**에 **작업 디렉토리별 적합한 봇**(Claude Code *와* Codex)을 두고, **디스코드**로 운영하며 봇끼리 협업합니다. ThisCodex는 Codex 쪽 — 스킬(`skills/thiscodex/`)로 설치하고 §3을 따라오시면 됩니다.

![ThisCode + ThisCodex 상세 배선 (tmux · app-server · 디스코드 · 볼트)](assets/architecture.png)
>
> **시작 전 권고:** 옵시디언 **폴더 구조**부터 잡고, 메모리·내부검색을 제대로 쓰려면 **옵시디언 설치** 권장. 옵시디언 없이도 단순 연결용 봇은 가능하나 메모리·내부검색 품질은 **보장되지 않습니다**.

ThisCodex는 OpenAI의 `codex` CLI 에이전트를 Claude Code 디스코드 봇과 **똑같이** 동작하게 만드는, 검증된 패턴을 담은 모음입니다. 같은 페르소나 규율, 같은 디스코드 입출력, 같은 볼트 규칙 + 여러 에이전트가 한 디스코드 작업공간에서 협업하는 규칙(봇끼리 호출법, 회의 스레드, 세션 시작 시 컨텍스트 주입)까지.

프레임워크가 아닙니다. 직접 조립하는 **문서화된 building block(구성 부품) 모음**이며, 모든 주장에 출처가 달려 있습니다.

---

## 도움말 & 시작하기

**처음이신가요?** Codex 에게 **"help 스킬 실행해줘"** 라고 말하면 전체 스킬 안내와 막힘 진단을 받을 수 있고, 터미널에서는 다음부터 시작하세요:

```
"help 스킬 실행해줘"                                    # (Codex 대화창) 전체 스킬 안내 + 막힘 진단
npx github:treylom/ThisCodex init                       # (터미널) 안내식 설치 시작
npx github:treylom/ThisCodex doctor --non-interactive   # (터미널) 설치 검증 보고서 — 질문 없이 결과만
```

**스킬 참고표:**

> 표의 `/이름` 은 **스킬 이름 표기**입니다 — Codex 입력창에 슬래시 명령으로 치는 것이 아니라(Codex CLI v0.145 기준 사용자 정의 슬래시 기제 없음), Codex 에게 **"«이름» 스킬 실행해줘"** 라고 요청하면 됩니다.

| 스킬 | 용도 | 주요 서브커맨드 |
|---|---|---|
| `/thiscodex` | Codex를 Claude Code 페르소나·규칙과 동일한 디스코드 봇으로 설정 | `init`, `doctor`, `run`, `logs`, `features`, `troubleshoot` |
| `/create-bot` | 연결된 브라우저 자동화 MCP로 디스코드 앱 생성 | 개발자 포털·인텐트·시크릿 비노출 토큰 수령·초대 |
| `/slack-bridge` | Slack Bolt(Python)로 Slack 봇을 로컬 엔진(Claude Code `claude -p` / Codex CLI `codex exec`)에 연결 | Slack CLI 인증·앱·매니페스트·엔진 라우팅(`codex:` 접두사)·스레드 이어 대화·회의 모드·엔진별 봇 분리 |
| `/prompt` | LLM·GPT·Gem·이미지 생성용 구조화된 프롬프트 작성 | `<작업설명>`, `review:`, `gpt:`, `gem:`, `image:`, `research:` |
| `/setup` | 단계별 안내 및 검증 | `init`, `status`, `doctor`, `hooks`, `aliases`, `guide` |
| `/test` | ThisCodex 스모크 테스트 실행 (메모리, tmux, 회의, 규칙, 훅, 설치기) | `<기능이름>`, `all` |

> `/slack-bridge` 는 봇이 초대된 공개 채널에서 **누가 쓴 글이든** 엔진을 돌려 답합니다 — 사람은 물론, 8단계 분기를 넣기 전에는 다른 봇의 글도 마찬가지입니다. 로컬 엔진을 맡겨도 되는 사람만 있는 채널에만 초대하세요. ThisCode 의 Slack 브리지(`claude/channel`: DM top-level 답·선택형 `*` 채널 와일드카드·자동 수신 이모지/✅ 반응·하트비트)와도 동작이 다르며, 비교표는 이 스킬 `SKILL.md` 맨 앞에 있습니다.

**각 스킬**의 `SKILL.md` 파일을 로드해 전체 옵션과 사용 예시를 확인하세요. 모든 스킬은 점진식 공개(progressive disclosure)를 따릅니다 — 요약부터 시작하고, 자세한 참고 자료는 필요할 때만 로드합니다.

---

## 피드백

ThisCodex를 써 보고 안 된 점이나 바라는 점이 있으면 **[킷 사용 피드백](https://github.com/treylom/ThisCodex/issues/new?template=kit-feedback.yml)** 양식으로 이슈를 열어 주세요(GitHub 계정 필요 · 이메일·실명 불필요). 받아들인 피드백은 고친 커밋이나 PR에 그 이슈 번호를 출처로 적습니다. 전체 흐름은 [CONTRIBUTING.md](CONTRIBUTING.md)에 있습니다.

---

## 1. 무엇이 되나

| 기능 | 상태 | 방식 |
|---|---|---|
| Codex CLI를 상시 디스코드 봇으로 | ✅ 작동 | `codex app-server`(화면 없는 백그라운드 실행) + 파이썬 bridge(다리) 데몬 `bot.py` + discord.py |
| 멀티 클라이언트 동일 스레드(봇 대화를 터미널 화면으로 관전·개입) | ✅ 작동 | 같은 app-server에 `codex resume <스레드ID> --remote ws://…` |
| 페르소나·볼트 규칙 자동 로드 | ✅ 작동 | 정본 `BOT_WD/AGENTS.md`; `SOUL.md`는 `AGENTS.md`가 없을 때만 쓰는 구형 fallback |
| 봇끼리 호출 + 회의 규율 | ✅ 작동 | `bot-roster.yaml`(단일 기준 파일)을 세션 시작 시 주입 |
| 안전 기본 / YOLO(전체 권한) opt-in | ✅ 작동 | 기본 `workspace-write`, `THISCODEX_YOLO=1` 시에만 `thread/start`·`thread/resume` 둘 다 `danger-full-access`·`never` 전송 ([계약](docs/yolo-bridge-contract.md)) |
| 이미지 생성 | ✅ 작동 | codex 내장 `image_gen.imagegen` 도구 |
| 웹 조회·검색 | ✅ 작동 | codex 내장 `web.run` 도구 |
| 디스코드 메시지 반응 추가 | ✅ 작동 | 노출된 `mcp__discord__react(chat_id, message_id, emoji)` 도구를 호출. 유니코드 이모지는 그대로, 커스텀 이모지는 `<:name:id>` 형식 |
| 디스코드 스레드 읽기 | ✅ 작동 | `mcp__discord__fetch_messages(channel=<thread_id>)` 호출. 스레드의 부모 채널이 allowlist에 있어야 하고 봇의 Discord 보기·기록 권한도 필요 |
| 디스코드 스레드 만들기 | ✅ **ThisCodex CLI** | 공개·비공개 스레드 만들기는 Discord 공식 기능이다. 서버·봇 권한에서 `CREATE_PUBLIC_THREADS`(「공개 스레드 만들기」)와 `CREATE_PRIVATE_THREADS`(「비공개 스레드 만들기」)를 허용한다. ThisCodex는 Discord 공식 REST API를 직접 호출한다. 현재 동봉된 공식 Discord MCP에는 이 생성 명령만 노출되지 않아, ThisCodex가 검토 우선 CLI로 제공한다. 공개 스레드: `thiscodex discord-thread public --channel-id <id> --channel-type <0\|5> --message-id <id> --name "공개 스레드"`; 비공개 스레드: `thiscodex discord-thread private --channel-id <id> --channel-type 0 --name "비공개 스레드"`. 먼저 계획만 확인하고 `--apply`를 붙여 다시 실행한다. `--channel-type`은 조회값이 아니라 운영자 선언값이다. 실행 전 Discord 채널 객체의 `type`(0=일반 텍스트, 5=공지)을 확인하며, 불일치는 Discord가 판정한다. 비공개 모드는 `invitable=false`가 기본이고, 참여자의 추가 초대를 허용할 때만 `--invitable true`를 명시한다. `reply_to`는 생성이 아니라 답장 참조다. |
| 디스코드 포털 인터랙티브 조작 | 🧭 **MCP 설정 경로** | 연결된 브라우저 자동화 MCP(통상 Playwright MCP). `/create-bot`이 도구 이름 하드코딩 없이 능력으로 탐지하며, 실계정 E2E는 계정 소유자 입회 게이트로 유지 |
| `computer_use`/`browser_use`(데스크톱·브라우저 제어) | ⏸️ **보류** | `codex features list`엔 `stable,true`로 뜨지만 **이를 노출하는 공식 `codex` 명령/서브커맨드가 없어서** CLI/app-server 경로에서 **호출 가능한 도구가 아님** (데스크톱 앱 번들 MCP 전용). 업스트림 추적: [openai/codex#20851](https://github.com/openai/codex/issues/20851). 우회 없이 정직하게 문서화 |

✅ 항목은 전부 실측 검증(§6 참고). ⏸️ 항목은 우회 안 하고 업스트림 이슈와 함께 정직 명시.

---

## 2. 구조

```
tmux 세션 "codex-bot"
├── 윈도우: infra
│     codex app-server --listen ws://127.0.0.1:4222   (화면 없는 LLM 런타임)
│        ▲ │  WebSocket 위 JSON-RPC
│        │ ▼
│     bot.py  ── discord.py on_message ──► 디스코드
│        - thread/start  (sandbox=danger-full-access, approvalPolicy=never)
│        - thread/resume (.codex-thread-id → 같은 파라미터 재전송) ← 핵심
│        - 매 턴: <channel chat_id message_id …> + "→ 답장"
│        - codex가 mcp__discord__reply 호출 → discord 플러그인이 REST 전송
│
└── 윈도우: codex
      codex resume "$(cat .codex-thread-id)" --remote ws://127.0.0.1:4222
      → 운영자가 같은 대화 스레드를 보고 직접 개입 가능
```

Claude Code 봇도 모양이 같습니다. 다만 들어오는 이벤트 주입이 `claude` 자체에 내장 vs Codex는 작은 파이썬 bridge가 `turn/start`로 주입. 나가는 응답은 동일(둘 다 `mcp__discord__reply` 도구 호출).

### 프로토콜 핵심 사실 (codex app-server JSON-RPC v2)

- 핸드셰이크(handshake, 연결 절차): `initialize` → `initialized` → `thread/start`(또는 `thread/resume`) → `turn/start` → 알림 스트림.
- 서버가 클라이언트에 보내는 요청 = **반드시 응답**: `mcpServer/elicitation/request`(discord MCP 허용은 `{"action":"accept","_meta":{"persist":"session"}}`), `item/*/requestApproval`, `item/tool/call`, `item/tool/requestUserInput`. 무시하면 그 턴이 영원히 멈춤.
- `thread/resume`는 디스크의 rollout 기록(`~/.codex/sessions/…/rollout-*-<tid>.jsonl`)에서 불러옴. `sandbox`+`approvalPolicy`를 받음 — **재전송 안 하면 resume된 스레드가 조용히 `workspaceWrite`/`networkAccess:false`로 떨어짐** (이번 작업에서 가장 까다로웠던 버그, §6).

---

## 3. 세팅

### 3.1 사전 준비
- `codex` CLI, `tmux`, 파이썬3 + 브리지 의존성 `discord.py`·`websockets`(`python3 -m pip install -r requirements.txt` — 우분투 24.04+/PEP 668 환경은 `--break-system-packages` 추가, 또는 `uv venv` 에 설치 후 `run.sh` 전에 `THISCODEX_PYTHON=.venv/bin/python` 지정. 런처는 그 인터프리터만 실행하며, 셸에서 venv 를 활성화해도 tmux 창에는 전달되지 않음), Claude Code 디스코드 플러그인(codex MCP 서버로 재사용).
- 플랫폼: macOS / Linux / **WSL2(Ubuntu 22.04+)**. 네이티브 윈도우 → WSL 사용. `computer_use`는 macOS Apple Events 의존이라 WSL/Linux에선 업스트림과 무관하게 불가.

### 3.1a Node installer

ThisCodex는 셸 의존이 없는 Node 설치기를 동봉합니다. **기본값은 대화형
guided onboarding** 입니다 — 플래그 없이 실행하세요:

```bash
npx github:treylom/ThisCodex init
```

guided `init`은 첫 질문으로 **자동(`auto`) / 수동(`manual`)**을 고른 뒤,
repo root, workspace, BOT_WD, state dir, Codex config,
superpowers 가용성, runner 안내, 최종 doctor 검증을 한 번에 한 질문씩 안전한
기본값과 함께 물으며 진행하고, 확인 후에만 파일을 씁니다. 사람뿐 아니라
**레포를 건네받은 AI 에이전트의 경로이기도 합니다 — 에이전트는 guided
`init`을 실행하고 각 질문을 사용자에게 중계해야 하며, 비대화형 설치를
스스로 실행하거나 "복사 = 설치 완료"라고 보고해선 안 됩니다.**

자동 모드는 `install/automation-policy.yaml`을 설치기의 strict YAML subset
reader가 읽어 코드에서 강제합니다. AI 에이전트가 수동 안내를 띄우기 전에는
`thiscodex automation-gate`를 호출해야 합니다. 이름 없는 관문은 차단되고,
시도 필수 관문은 app-server bridge가 현재 턴에 독립 기록한 완료 이벤트만
소비합니다. 자격증명·CAPTCHA·동의·소유권처럼 이름 있는 사람 관문은
`human_required`로 기록합니다. 반환되는 짧은 receipt는 Discord PreToolUse
훅과 bridge fallback이 함께 확인합니다. 감사 로그에는 정책 라벨과 증거 좌표만
남고 도구 인자·결과·페이지 본문·URL·raw 오류는 남지 않습니다
(`~/.config/thiscodex/automation-attempts.jsonl`, mode `0600`).
브라우저 작업은 정책에 등록된 Playwright·claude-in-chrome 중 선택한 provider를
완료·정책상 사람 보안 관문·기록된 provider/tool 실패 중 하나까지 유지합니다.
도구를 시작만 하고 설명으로 바꾸는 것은 완료가 아닙니다.

`--apply`는 `thiscodex` 스킬을 Codex가 스캔하는 계층(기본
`~/.agents/skills/thiscodex`)으로 복사하고, 선택 시 `~/.codex/config.toml`을
백업 후 패치하며, OS별 runner 실행 안내를 출력합니다. scope A에서는 데몬을
자동 시작하지 않습니다. 설치는 매니페스트 기반(`install/thiscodex.install.json`)
이고 `thiscodex doctor`가 같은 verify 검증을 다시 실행합니다.

스킬 배치와 guided onboarding은 다른 경로입니다. `SKILL.md`를 Codex 스킬
계층에 복사하면 스킬을 보이게 할 뿐, **완료된 onboarding이 아닙니다.**
guided onboarding은 repo, workspace, BOT_WD, state dir, Codex config,
superpowers, runner 안내, 최종 doctor 검증까지 확인한 뒤에만 봇 준비
완료라고 말합니다.

#### CI · 자동화 (비대화형 명시 옵트아웃)

비대화형은 CI·진단 전용이며, 반드시 명시 플래그로 요청해야 합니다:

```bash
npx github:treylom/ThisCodex init --non-interactive
npx github:treylom/ThisCodex init --apply --yes --answers <answers.json>
```

비대화형(`--non-interactive`)은 CI·진단 모드이지 guided onboarding이
아닙니다. 누락된 경로를 발명하지 않습니다. 필수 결정이 없으면 조용히
계속하거나 스스로 답을 채우지 않고 — 입력이 가능하면 대화형 복구 힌트를,
불가능하면 명확한 Next command를 — 출력하고 멈춥니다.

Windows에서는 WSL을 먼저 쓰세요. tmux가 없으면 ThisCodex는 tmux 한 줄
안전선을 씁니다. tmux가 왜 필요한지 설명하고 설치 명령 한 줄만 제안합니다.
그 한 줄도 명시 동의가 있을 때만 실행합니다. alias는 `confirmed_repo_root`, `confirmed_bot_wd`,
`confirmed_state_dir`가 확정된 뒤에만 생성하므로 임시 경로가 shell에 박히지
않습니다.

WSL 안에서 실행 중이면 WSL -> Windows 스킬 동기화가 1급 단계입니다.
설치기는 `/mnt/c/Users/*`를 감지하고 사용할 Windows 프로필을 확인한 뒤,
`thiscodex` 스킬만 `%USERPROFILE%\.agents\skills\thiscodex`로 동기화합니다.
다른 Windows 스킬은 보존하고, 복사 뒤 `SKILL.md` 일치를 검증합니다.

`/using-superpowers` 인터뷰 전에 superpowers가 필요합니다. Codex superpowers
bundle이 없으면 설치기는 멈추고 superpowers 다음 명령을 출력합니다. guided
interview가 끝난 것처럼 진행하지 않습니다.

#### Installer ownership

Node installer가 Codex 스킬 배치의 단일 정본입니다. `skills/thiscodex`를
선택한 Codex-visible 계층(기본 `~/.agents/skills`, 선택 시 repo-local
`.agents/skills`)으로 복사합니다. ThisCodex는 별도 shell sync 스크립트를
두 번째 경로로 동봉하지 않습니다. 중복 sync 경로는 drift가 나고 Windows에서
실행하기 더 어렵습니다.

`scripts/launch.sh`는 이미 bridge를 직접 운영하는 사람을 위한 legacy/tmux
fallback입니다. 새 사용자는 Node runner guide를 따릅니다. `launch.sh`를
쓸 때는 `THISCODEX_SHELL=${SHELL:-/bin/sh}`(또는 명시 shell 경로)을 설정해
zsh가 없어도 실행되게 합니다.

사용자가 YOLO/full-access를 명시 선택하면, bridge의 per-turn
`sandbox:"danger-full-access"`와 `approvalPolicy:"never"`가 있어도
`~/.codex/config.toml`에 `sandbox_mode = "danger-full-access"` 및
`approval_policy = "never"`가 없으면 Codex app-server 기본값에 clamp될 수
있다고 경고합니다. installer는 Q6e YOLO opt-in 경로에서만 보안 경고와 백업
후 두 key를 추가할 수 있습니다. safe mode는 계속 zero-config 기본값입니다.

### 3.2 `~/.codex/config.toml`
```toml
# AGENTS.md가 Codex 정본 파일명이며 SOUL.md는 구형 fallback 전용.
project_doc_fallback_filenames = ["SOUL.md"]
project_doc_max_bytes = 65536

[tui]
# tmux 등 터미널 멀티플렉서에서 창 크기 변경·재그리기 시 스크롤백 전체 재출력을 막기 위해 고정 대체화면 사용.
alternate_screen = "always"

[mcp_servers.discord]
command = "bun"
args = ["run", "--cwd", "<discord 플러그인 경로>", "start"]
[mcp_servers.discord.env]
DISCORD_STATE_DIR = "~/.claude/channels/discord-<봇이름>"
```

### 3.3 봇 작업 디렉토리
봇 작업 폴더에는 정본 `AGENTS.md` 하나를 둔다. 이 파일 안에 SOUL v2
페르소나 capsule과 정적 디스코드 답장 규칙(§4)을 넣고 rules 라우터를
가리킨다. Codex는 디렉터리마다 지시 파일 하나만 선택하므로 같은 폴더의
`SOUL.md`를 `AGENTS.md`와 함께 로드하지 않는다. `SOUL.md`는 `AGENTS.md`가
없는 구형 설치의 fallback으로만 남긴다. **매 턴 정적 페르소나 텍스트를
재주입하지 않는다.**

### 3.4 실행 (접근 권한을 주는 건 bridge)
2-윈도우 tmux 런처(`scripts/launch.sh`): `infra` 윈도우는 `LAUNCH_CMD`(codex app-server + bridge 데몬), `codex` 윈도우는 같은 app-server에 터미널 화면(TUI)을 붙여 실시간 관전·개입.

러너 생성을 수락한 흐름에서는 가이드 init이 한 단어 런처 블록을
**기본 추천(기본값 yes)**으로 제시하며, 사용자가 `no`라고 명시적으로 거부할
때만 건너뜁니다. 저장소와 봇 작업 폴더를 확인한 뒤 출력되는 alias는 생성된
`<BOT_WD>/run.sh`를 호출합니다.
`thiscodex-start`(하위 호환 이름 `thiscodex-discord` 포함)는 같은 이름의 tmux
세션만 정확히 정리한 뒤 다시 띄우고, `thiscodex-stop`은 그 세션만 끄며,
`thiscodex-attach`·`thiscodex-tui`는 그 세션에 다시 연결합니다. 영구 사용을
원할 때만 검토한 블록을 shell rc에 붙여 넣습니다. 설치기는 rc를 자동 수정하지
않고 개발자 컴퓨터의 고정 경로도 넣지 않습니다.
guided init은 짧은 런타임 이름도 묻고, 그 한 값을 정확한 tmux 세션·`BOT_NAME`·
한 단어 런처 alias(예: `pt`)에 함께 사용합니다.
붙여 넣은 rc 블록과 alias 호출을 같은 줄에서 이어 실행하면 셸이 alias 정의 전에
그 줄 전체를 먼저 파싱해 실패할 수 있으므로, 새 터미널을 열거나 블록을 별도
줄에서 먼저 source한 뒤 호출합니다.

`launch.sh` 는 감독만 하고, **실제 sandbox 를 보내는 건 bridge 데몬**입니다. 참조 bridge 는 본 레포에 동봉: [`examples/bot.py`](examples/bot.py), 지켜야 할 규칙은 **[YOLO bridge 계약](docs/yolo-bridge-contract.md)**. 핵심:

- **기본 안전, YOLO opt-in, 봇별 선택**: 봇이 env `THISCODEX_YOLO=1` **또는** operator 통제 sentinel(`THISCODEX_YOLO_FILE`, 기본 `~/.claude/channels/discord-<BOT_NAME>/.thiscodex-yolo` — 봇별, **모델 writable dir 밖**이라 모델이 safe→YOLO self-upgrade 불가)로 opt-in 안 하면 `sandbox:"workspace-write"`+`approvalPolicy:"on-request"`. opt-in 한 봇만 `danger-full-access`+`never`. 호스트 무제한 접근은 봇별 의식적 선택이지 무설정 동작 ❌ — 계약의 보안 절 먼저 읽기.
- **`thread/start`·`thread/resume` 둘 다 동일 sandbox/approval 재전송** — resume 누락 시 첫 재시작 후 안전 기본값으로 silent fallback(§6). 계약에서 필수 조항.
- bridge 가 discord MCP 승인을 `persist:"session"` 자동 수락.
- 긴 턴 침묵 갭 방지 = bridge-level progress heartbeat(계약 heartbeat 절 + soul/AGENTS 능동보고 규율).

### 3.5 GitHub 인증 & superpowers
- GitHub: 실행 전 `gh auth login`(또는 환경변수 토큰) → codex `exec`가 push/PR 가능.
- Superpowers/스킬: codex는 `AGENTS.md`를 읽음. 스킬 디렉토리와 마이그레이션 규칙(§5)을 가리켜 두면 스킬 호출이 풀림.

---

### 3.6 Codex 훅 — 플러그인 등록·사람 신뢰·집계 검사

1.1.0부터 `hooks/hooks.json` 하나가 12개 필수 훅을 플러그인 소유로
등록합니다. `/plugins`에서 ThisCodex를 설치·활성화한 뒤 **새 세션**을
시작하세요. `~/.codex/hooks.json`에 같은 훅을 손으로 합치지 않습니다.
모든 번들 명령은 먼저 `hooks/lib/bot-only.sh`를 지나므로
`DISCORD_STATE_DIR`이 없는 일반 Codex 세션에서는 대상 실행 0회·stdout
0바이트·exit 0입니다.

필수 12개는 SessionStart의 `bot-session-init.sh`, UserPromptSubmit의
`rule-router.sh`, PreToolUse의 `dispatch-room-gate.py`·
`automation-handoff-gate.py`·`discord-readability-gate.py`·
`automation-no-interactive.sh`·`verify-before-push.sh`, Stop의 `meeting-stop-reread.sh`·`reply-gate.sh`·
`completion-gate.sh`·`dispatch-verify.sh`·`kst-timestamp.sh`입니다.
`meeting-liveness.py`는 자동 번들 밖의 운영자 도구입니다.

등록은 활성화가 아닙니다. Codex는 사람이 `/hooks`에서 현재 정의를 검토해
신뢰하기 전까지 훅을 건너뜁니다. 순서는 다음과 같습니다.

```text
1. thiscodex hooks --apply
2. /plugins에서 ThisCodex 설치·활성화 → 새 Codex 세션 시작
3. /hooks에서 ThisCodex 12개 현재 정의 검토·신뢰
4. thiscodex hooks --verify
```

검사는 정확한 번들·공통 가드·플러그인 활성·현재 trust hash 12개·옛 등록
충돌 0을 모두 관측해야 exit 0입니다. 신뢰 전 상태는
`registered_pending_trust`이며, 검사 통과 뒤에만 `active`입니다.
`thiscodex doctor`도 대표 훅 1개가 아니라 이 집계 검사를 그대로 씁니다.

마이그레이션은 삭제 전에 소유를 증명합니다. `thiscodex hooks --apply`는 필수
12개 basename과 함께 ① 봇 세션 래퍼 경유 ② 대소문자를 무시한 ThisCodex
경로 ③ 이름이 `thiscodex`인 형제 plugin manifest ④ 대상 파일 부재 중 하나가
확인된 옛 JSON 항목만 백업 후 원자 제거합니다. 미해결 `$` 변수가 있는 경로는
④를 쓰지 않으며, 현 번들 파일과 SHA-256이 같다는 사실만으로는 소유를
증명하지 않습니다. 이름만 같은 소유 불명 JSON·inline `config.toml` 훅은
보존하고 좌표를 경고하되 검사 실패로 세지 않습니다. 소유가 증명된 ThisCodex
inline 훅은 자동 수정하지 않고 충돌로 세어, 사람이 `/hooks`에서 검토할 한
동작과 함께 exit 1을 냅니다. 두 번째 깨끗한 apply는 파일·mtime·backup을
바꾸지 않습니다.

### 3.7 문제 해결 — 봇은 로그인했는데 답이 없다

원인 다섯이 증상 하나를 공유한다(전부 2026-08-09 WSL 실측). 먼저 반응 이모지로
증상을 반 가른다: **내 메시지에 🔍 가 안 붙었으면 봇이 아예 못 들은 것**(대개
봇 *user* 가 아니라 동명 *역할* `<@&…>` 을 부른 경우 — 초대 시 같은 이름 역할이
자동 생성된다), **🔍 는 붙었는데 답이 없으면 아래 나가는 쪽 문제.** 순서대로
확인 — 브리지 로그(`run.sh` 의 `infra` 창)가 각 항목을 경고해 준다:

| 확인 | 무엇이 깨졌나 | 처방 |
|---|---|---|
| `~/.codex/config.toml` 에 `[mcp_servers.discord]` 있나? | codex 에 답장 도구 자체가 없음(새 기기) | §3.2 블록 추가 |
| 그 항목의 `DISCORD_STATE_DIR` = **이** 봇인가? | 답장이 다른 봇 명의로 나가거나 그쪽 토큰에서 죽음 | 생성된 `infra-launch.sh` 가 `-c` 로 고정해 줌; 수동 실행은 config.toml 정렬 |
| `.env` 줄바꿈이 LF 인가? (윈도우 붙여넣기 = CRLF) | bot.py 는 로그인까지 되는데 디스코드 도구만 «토큰 없음»으로 죽음 | `sed -i 's/\r$//' <상태폴더>/.env` |
| `BOT_WD/AGENTS.md` 있나? (§3.3) | 모델이 답을 쓰고도 **도구를 안 부름** — 말 없는 봇, 오류 0 | `init --apply` 가 이제 만들어 줌; Discord Reply Rule 절 유지 |
| `<상태폴더>/access.json` 에 내 채널이 있나? | MCP 는 뜨는데 **발신을 전부 거부**(`reply failed: … not allowlisted`) — 듣긴 하는데 답만 안 옴; 이제 브리지가 거부 사유를 채널에 알려 줌 | 씨앗으로 깔린 `access.json.example` 복사 → 채널·유저 id 기입 → 재시작 |

존재 ≠ 행동: 고친 뒤에는 **고친 시점 이후의 실제 왕복 1회**로 증명한다
(수리 전에 온 답장은 아무것도 증명하지 않는다).

## 4. 멀티 에이전트 규칙 (왜 봇 하나가 아닌가)

Claude Code + Codex 에이전트가 공존하게 하는 규칙. `bot-roster.yaml`(단일 기준 파일)에 있고 세션 시작 시 주입:

- **봇끼리 호출**: 공용 채널에서 다른 봇 대상 메시지는 **반드시** `<@user_id>` 멘션 또는 `reply_to`. 아니면 받는 봇이 조용히 버림(silent drop). 봇 `user_id`는 봇 토큰 첫 base64 조각에서 결정적으로 추출 — 추측 금지.
- **직통 채널은 멘션 규칙 면제**(`require_mention: false`).
- **회의 = 전용 스레드**: 봇 2개↑·10분↑·안건 있음 중 2개 충족 시 전용 스레드 신설, 본 채널엔 안내만. 단발 relay/ACK는 본문 유지.
- **세션 시작 주입**: 단일 렌더러(`roster-inject.py`)가 같은 좌표·규칙을 Claude Code 봇(세션 init 훅)과 Codex 봇(플러그인 소유 `hooks/hooks.json`) 양쪽에 주입.
- **디스코드 답장 규칙(정적, AGENTS.md — 매 턴 아님)**: 각 턴은 `<channel chat_id="…" message_id="…">`로 들어옴 → `mcp__discord__reply(chat_id, reply_to=message_id)`로 답장. 페르소나·볼트 규율은 정본 `AGENTS.md`가 자동 로드되므로 항상 적용.

---

## 5. Claude Code ↔ Codex 마이그레이션 규칙

| 항목 | Claude Code | Codex 대응 |
|---|---|---|
| 페르소나·규칙 로드 | `CLAUDE.md` + 세션 시작 훅 | 정본 `AGENTS.md`; `SOUL.md`는 `AGENTS.md`가 없을 때만 구형 fallback |
| 들어오는 디스코드 이벤트 | `claude --channels` 내장 | `bot.py` bridge → `turn/start` |
| 나가는 응답 | `mcp__discord__reply` 도구 | 동일(discord 플러그인=codex MCP) |
| 도구 승인 | 권한 모드 | `approvalPolicy` + bridge 자동수락 |
| 스킬 | Skill 도구 | `AGENTS.md` 선언 스킬 디렉토리, 정식 지원 전엔 shell/`exec` 경유 |
| 지속성 | 세션 메모리 | rollout `thread/resume` + `.codex-thread-id` |
| 샌드박스 | 권한 프롬프트 | `sandbox` enum; **resume 시 재전송 필수** |

요령: **메시지마다 바뀌는 동적 정보는 bridge 프롬프트에, 정적인 것은 전부 `AGENTS.md`로**(자동 로드되므로 매 턴 재주입은 순수 노이즈).

---

## 6. 근거 (모든 ✅ 추적됨)

- Codex 봇 동등성 + 9 디버깅 사이클: vault 회의록 `2026-05-15-codex-discord-bot-poc`.
- 멀티 클라이언트 동일 스레드: 2번째 WS 클라이언트 붙여 bridge 실시간 히스토리 읽어 검증.
- `computer_use`/`browser_use`: `codex features list`엔 플래그 `stable,true`지만 **이를 노출하는 공식 명령/서브커맨드가 없어 호출 가능한 도구가 아님**. 삼각검증: features list(플래그 true) vs GitHub #20851(데스크톱 앱 번들 MCP 전용) vs 깨끗한 app-server×`dangerFullAccess` 턴 → 도구목록=`web.run, exec_command, image_gen…`(브라우저/컴퓨터 도구 없음). 6신호 수렴, confound 없음.
- resume-sandbox 버그: `sandbox` 재전송 안 한 `thread/resume` → 실효 `workspaceWrite`/`networkAccess:false`; 재전송으로 수정 → `{"type":"dangerFullAccess"}` 검증. **[YOLO bridge 계약](docs/yolo-bridge-contract.md)** 의 필수 조항으로 명문화 + [`examples/bot.py`](examples/bot.py) 구현.

---

## 7. 보안 주의 (#20851 도착 후 computer-use 켜기 전 필독)

업스트림이 `computer_use`를 CLI에 노출하면, 신뢰 불가한 디스코드 텍스트를 LLM의 "데이터로 취급" 지시로 흘려보내지 말 것 — 강제력 0. 필수: 코드레벨 기본거부, URL 허용목록(`file:`/`javascript:`/사설망/메타데이터 IP 차단), 일회용 브라우저 프로필, 민감 필드 `type`/`click` 차단, 허용·거부 전수 감사로그, 위임에 nonce/만료/HMAC. (출처: GPT-5.5 적대적 검토, 2026-05-16.)

---

## 8. 상태

- ✅ Codex 디스코드 봇·멀티클라이언트·roster/세션주입·안전/YOLO sandbox·image_gen/web.run/exec — 작동·검증.
- ✅ **참조 bridge 동봉** — [`examples/bot.py`](examples/bot.py) + 실행 가능 **[YOLO bridge 계약](docs/yolo-bridge-contract.md)**(안전기본 vs opt-in YOLO·resume sandbox 재전송·progress heartbeat). 배포 시 접근권한 부여 bridge 를 직접 짤 필요 없음.
- ⏸️ computer_use/browser_use — [openai/codex#20851](https://github.com/openai/codex/issues/20851) 대기.
- 🔁 스킬 이식성(Codex가 Claude Code 스킬 사용) + WSL/윈도우 codex 스킬 흡수 — 진행 중(협업). superpowers는 upstream 자체 codex 경로로 설치 → [docs/skill-portability.md](docs/skill-portability.md) §2.5.
- ✅ Progressive-disclosure **rules 시스템**(규칙을 다 넣지 않고 상황별 참조 — context bloat 방지) — 컨벤션 동봉, [docs/rules-system.md](docs/rules-system.md).
- ✅ **가역 메모리 정리(지우지 않고 옮김)** (`scripts/memory_dreaming.py`) — 안 쓰는 메모리를 작업공간 밖 보관소로 옮기고 명령 한 줄로 체크섬 검증 복원. 9칸 전부 같은 기준표 **Codex 메모리 칸 포함**(`~/.codex/memories`, cold subdir env 설정), 보수적(자동이동 게이트·애매하면 사람검토)·기준 자기보정·주1회 강제. 쉬운 설명: [docs/memory-dreaming.md](docs/memory-dreaming.md).
- ✅ **회의 watchdog** (`scripts/meeting_watchdog.py`) — **회의마다 권장 (감시 봇 1개 초대, 첫 dispatch 전에 가동)**. 회의 스레드 신설 시 YAML 강제 ~5분 진행 점검(메인테이너 vault 는 ~3분 운영), 목표+전체 작업 완료 시에만 자동 종료(Claude `/goal` 응용), fail-closed = 살아있는 회의 절대 잘못 종료 안 함. [docs/05-meeting-thread-protocol.md](docs/05-meeting-thread-protocol.md) §2.3 + [rules/meeting-protocol.md](rules/meeting-protocol.md) §5 와 짝.
- ⚙️ **설정 가이드**(정본 AGENTS.md + SOUL v2 capsule · rules · Skills 2.0 체크리스트) — [docs/SETUP-CONFIG-GUIDE.md](docs/SETUP-CONFIG-GUIDE.md).

라이선스: 레포 참조. 본인이 통제하는 머신 + 신뢰 가능한 비공개 디스코드 서버에서만 사용.
