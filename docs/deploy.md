# 공용 서버 배포 (172.30.162.128, Windows, D-79·D-85)

ax-prototype을 데이터 딕셔너리(DSTD)와 같은 서버에 올린다. PostgreSQL은 같이 쓰고 데이터베이스·계정·스키마와 WAS 포트를 나눈다. DSTD 사이트(8080)와 그 데이터베이스는 건드리지 않는다.

| 구성 | DSTD | ax-prototype |
| --- | --- | --- |
| WAS | 8080 | **8787** (작업 스케줄러 "ax-prototype") |
| PostgreSQL | 기존 데이터베이스 | 같은 서버, 데이터베이스 `ax_demo`, 계정 `ax_app`, 스키마 `ax` |
| 시계열 | — | PostgreSQL 표 `ts_point` (`AX_TS_STORE=postgres`). 로컬 시연 PC는 InfluxDB |
| Node.js | — | 패키지에 포함(`node\node.exe`, v22.22.0) |
| 로컬 LLM | — | 없음(AI 도우미는 규칙 기반으로 답함). Ollama를 두면 `AX_OLLAMA_URL` |
| 주소 | http://172.30.162.128:8080/ | http://172.30.162.128:8787/ |

## 1. 패키지 만들기 (개발 PC 또는 클라우드 세션)

```
npm run package:server     # dist/package/ax-prototype-<버전>.zip 과 .sha256
```

## 2. 패키지 올리기 (DSTD와 같은 방식)

VPN 노트북의 Claude Code 세션(또는 PowerShell)에서 한 번에 보낼 때:

```
$env:AX_DEPLOY_TOKEN = '<receive.ps1이 보여 준 토큰>'
npm run package:server
npm run send:package
```

직접 보낼 때:

서버에서 `receive.ps1`을 켜고, VPN PC에서:

```
curl.exe -T <경로>\ax-prototype-<버전>.zip -H "X-Token: 토큰" http://172.30.162.128:8090/ax-prototype-<버전>.zip
```

서버에서 SHA-256을 확인한다: `Get-FileHash D:\incoming\ax-prototype-<버전>.zip -Algorithm SHA256`

## 3. 설치·업그레이드 (서버, 관리자 PowerShell)

```
Expand-Archive D:\incoming\ax-prototype-<버전>.zip -DestinationPath D:\incoming -Force
powershell -ExecutionPolicy Bypass -File D:\incoming\ax-prototype-<버전>\install.ps1
```

- 처음 설치: PostgreSQL 관리자(`postgres`) 비밀번호를 한 번 묻는다(저장하지 않음). 계정 `ax_app`(비밀번호는 무작위 생성), 데이터베이스 `ax_demo`, 스키마 `ax`를 만들고 `D:\ax-prototype\ax-prototype.env`에 설정을 쓴다(관리자·SYSTEM만 읽기). 이어서 시연 데이터 적재·검증, 작업 스케줄러 등록(부팅 시 시작, 실패 시 재시작), 방화벽 TCP 8787 허용, 상태 확인까지 한다.
- 업그레이드: 같은 명령. 설정 파일은 유지하고 파일을 바꾼 뒤 시연 데이터를 다시 적재한다(화면 처리 기록 초기화). 유지하려면 `-SkipSeed`(단, 테이블 구조가 바뀐 버전이면 다시 적재해야 한다).
- 옵션: `-InstallDir D:\ax-prototype -PgHost localhost -PgPort 5432 -PgAdminUser postgres -Port 8787`
- 로그: `D:\ax-prototype\logs\api.log`. 상태: `http://localhost:8787/api/health` (`postgres: true`, `timeSeries: postgres`)

## 4. 확인

노트북 브라우저에서 http://172.30.162.128:8787/ 을 연다. 상단 바에 "가상 데이터 · DB 연동"이 보이면 된다.

## 확인하지 못한 것

- `install.ps1`은 이 저장소 환경(Linux)에서 실행해 보지 못했다. 패키지 안의 서버 코드로 같은 순서(계정 생성 → 적재 → 검증 → 기동)는 확인했다.
- 서버의 PostgreSQL 버전(12 이상 필요), 포트 8787 사용 여부, PostgreSQL 관리자 계정 이름.
