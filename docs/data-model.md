# 데이터 모델

모든 데이터는 `npm run gen:data`가 고정 시드로 만든 가상 데이터다. 계층은 ISA-95의 장비 계층(기업 → 사업장 → 영역 → 라인 → 설비)을 참고했다.

## 1. 계층과 키

```
회사 HGM
└─ 사업장 ASN · GMH · DGU · HWS
   └─ 라인 ASN-PR1 …            (공정 유형: press, welding, injection, painting, machining, assembly)
      └─ 설비 ASN-PR1-M01 …      (감시 대상 여부, 수집 장치)
         └─ 센서 ASN-PR1-M01-VIB …
제품(품번) HG-FSM-210 … ── 고객사 CUS-A·B·C
금형 MLD-GMH-410-01 …  ── 설비에 장착 이력
자재 로트 MAT-… ── 생산 로트에 투입
```

- 키는 사업장 코드로 시작한다. 실제 설비 번호 체계를 흉내 내지 않는다.
- 생산 로트 키: `LOT-<라인>-<YYMMDD>-<교대>-<순번>` 예: `LOT-ASN-PR1-260924-B-02`. 한 교대에 두 제품을 설비별로 나눠 만드는 GMH-IM1은 순번 자리에 사출기 번호를 쓴다(예: `LOT-GMH-IM1-260924-B-05`, D-76).

## 2. 데이터 묶음

| 묶음 | 내용 | 단위·기간 | 파일 |
| --- | --- | --- | --- |
| 기준정보 | 사업장, 라인, 설비, 센서, 금형, 제품, 고객사, 교대, 사용자, 역할, 수집 장치 | — | `master/*.json` |
| 단가·기준선 | 가상 단가, 기준선 기간, 투자비, 변경 이력 | 적용 시작일별 | `master/unit-costs.json`, `master/ax-settings.json` |
| 생산 실적 | 라인 × 교대 × 제품: 계획 수량, 총생산, 양품, 불량(유형별), 재작업, 가동 시간 | 교대, 1년 | `production/<사업장>.json` |
| 생산 로트 | 로트별 수량, 설비, 금형, 자재 로트, 공정 조건 요약(평균·최소·최대), 검사 결과, 출하처 | 로트(교대당 1~3개), 1년 | `lots/<사업장>-<분기>.json` |
| 비가동 사건 | 설비, 시작·종료, 손실 분류, 원인 코드, 메모 | 사건, 1년 | `events/downtime-<사업장>.json` |
| 설비 센서 특징값 | 감시 설비별 진동 RMS, 베어링·모터 온도, 전류(시간 평균) | 1시간, 6개월 | `sensors/hourly-<사업장>.json` |
| 설비 센서 상세 | 시나리오 설비의 1분 값 | 1분, 최근 24시간 | `sensors/minute-<설비>.json` |
| 정비 오더 | 유형(예방·사후·예지), 단계, 요청·승인·작업·완료 시각, 작업 시간, 부품비, 연결된 AI 결과 | 건, 1년 | `maintenance/work-orders.json` |
| 품질 클레임 | 고객사, 품번, 접수일, 불량 유형, 수량, 단계, 연결 로트 | 건, 1년 | `quality/claims.json` |
| 에너지 | 라인·유틸리티 × 에너지원(전력, 압축공기, LNG) | 1시간 1년, 15분 최근 7일 | `energy/hourly-<사업장>.json`, `energy/quarter-<사업장>.json` |
| 알림 | 규칙·AI·시스템 알림 | 건, 최근 60일 | `events/alerts.json` |
| AI 결과 기록 | 과거 AI 결과와 판정(채택·기각, 사유) | 건, 6개월 | `ai/results.json` |
| 수집 상태 | 수집 장치별 마지막 수신 시각, 미수신 구간 | 현재 | `events/collection.json` |

AI 엔진의 현재 결과(건전성, 잔여수명, 원인 후보)는 저장하지 않고 화면이 열릴 때 데이터에서 계산한다. 과거 결과와 판정만 기록으로 둔다.

설비 가동 화면(OPS-060)의 공정도는 데이터가 아니라 화면 구성이라 `config/hmi/HMI-<사업장>-<번호>.json`에 둔다(사업장마다 시연 화면 1개, 게시 v1). 객체는 설비 심볼(설비·신호 연결), 선(컨베이어·배관), 영역(라인 연결), 글자 네 종류이고 좌표는 1600 × 900 논리 캔버스 기준이다. 화면 디자이너(SET-080)의 편집본과 이후 게시본은 브라우저 저장소 덧씌우기(`ax-prototype.hmi-screens`, D-04)다(D-71).

## 3. 규모와 용량 목표

| 항목 | 대략 |
| --- | --- |
| 라인 11개, 설비 154대(감시 56대), 센서 168개(감시 설비 × 진동·온도·전류), 금형 38개, 제품 10개 | |
| 교대 실적: 11라인 × 약 3교대 × 300일 × 제품 1~2 | 약 1.5만 행 |
| 로트: 교대당 1~2개, 대형 사출 1라인은 사출기별 | 약 1.5만 건 |
| 비가동 사건: 고장·교체(5분 이상). 소정지는 교대 실적의 건수·합계로 둔다 | 약 1만 건 |
| 센서 특징값: 56대 × 3신호 × 4,382시간 | 약 74만 값 |
| 에너지: 11라인 + 유틸리티 4 × 평균 2.3원 × 8,760시간 | 약 30만 값 |

- `public/mock` 전체 30MB 이하, 파일 150개 이하로 한다. 3단계 결과: 55개, 17.0 MB. 게시 한도(한 버전 511개 파일)에서 글꼴 파일 몫을 빼야 하기 때문이다(D-11).
- 시계열은 v1처럼 정수 배열 + 배율로 저장한다. 공정 조건 요약값은 `digits`에 맞춰 반올림한다.
- 사업장·기간으로 파일을 나눠 화면이 필요한 것만 읽는다.

## 3-1. 라인 구조

- 사출·가공 라인은 설비가 나란히 일한다(parallel). 설비 1대의 정지는 라인 시간으로 1/설비 수만큼 손실이다. 교대 실적의 손실 분은 라인 기준 분이다.
- 프레스·용접·도장·조립 라인은 직렬이다. 설비 정지가 곧 라인 정지다.
- 라인마다 투입 인원(crew)과 납기 제약 여부(constrained)를 둔다(D-18).
- 제품의 마지막 라인 로트만 출하한다. 앞 라인 로트는 다음 라인으로 넘어간다.

## 4. 일관성 규칙(테스트로 검사)

1. 라인 합 = 사업장 합 = 전사 합(수량, 시간, 에너지, 금액)
2. 양품 + 불량 = 총생산, 재작업 ⊂ 불량
3. 계획 가동 시간 − 6대 손실 합 = 완전 가동 시간(오차는 반올림 1초 이내)
4. 교대 실적의 정지 손실 시간 = 같은 교대 비가동 사건 시간의 합
5. 로트 수량 합 = 교대 실적 총생산
6. 클레임 → 로트 → 설비·금형·자재 로트·공정 조건 연결이 끊기지 않는다
7. 정비 오더의 완료 시각 이후에 같은 고장 모드 신호가 정상 범위로 돌아온다(예지 정비 사례)
8. 비생산 시간 에너지 사용량은 교대 일정 밖 시간의 합과 같다

## 5. 시나리오 반영 위치(생성 규칙)

| 시나리오 | 데이터 |
| --- | --- |
| SC-01 | `sensors/hourly-ASN`의 ASN-PR1-M01 진동·온도 상승(09-18~), `ai/results`에 09-22 이상 탐지, `maintenance/work-orders`에 '요청' 단계 1건과 6월 예지 정비 완료 1건 |
| SC-02 | `lots/GMH-*`의 09-21 이후 IM1 4호기 로트: 고정측 금형 온도 편차·건조 시간·불량 수량, `production/GMH` 불량 증가 |
| SC-03 | `events/downtime-DGU`의 MC1 소정지 증가(주로 C조), `lots/DGU-*` 공구 수명 후반 사이클 증가 |
| SC-04 | `energy/hourly-HWS` 압축공기 기저 사용량 09-07 이후 상승, 추석 연휴(09-24~27)에 뚜렷 |
| SC-05 | `quality/claims` 09-28 고객사 B 클레임, `lots/ASN-*` 09-14~16 WD1 3개 로트의 전극 팁 타점 상한 근처 |
| SC-06 | 2026-04 이후 고장 빈도·불량률·원단위가 기준선보다 낮아지도록 생성 모수를 바꾼다(사업장별로 다르게) |
| SC-07 | `events/collection`의 DGU-MC2 수집 장치 09-30 14:05 이후 미수신, 해당 구간 값은 null |
| SC-08 | `ai/results`에 09-23 GMH-PT1 건조로 2호 온도 이상 탐지와 기각(사유: 센서 교정) |

## 6. 원본 시스템과 과업 범위 (D-63)

제조 AX는 업무 기록 시스템이 아니라 기존 시스템의 데이터를 읽어 분석·판단하는 층이다. 각 데이터의 원본은 아래 시스템이고, AX는 연계해 조회한다. 원본 시스템이 없는 고객은 정해진 엑셀 양식으로 작성해 업로드한다(SET-070에서 업로드 이력 관리). 측정 장비 직접 연계와 수기 입력 화면은 범위 밖이다.

| 데이터 | 원본 시스템 | 시스템이 없을 때 | AX가 직접 갖는 것 | 화면 |
| --- | --- | --- | --- | --- |
| 생산 실적·로트·출하 | MES | 엑셀 양식(교대 실적, 로트) | — | OPS·QUA |
| 설비 가동·정지 사건 | MES·설비 수집 장치 | 엑셀 양식(정지 사건) | 수집 상태(미수신) | OPS-030, OPS-050 |
| 설비 센서 | 수집 장치·PLC | 없음(예지 진단 불가로 표시) | AI 진단·판정 | MNT-010·011 |
| 검사 결과·품질 비용 | QMS, 검사 장비가 이미 모은 결과 | 엑셀 양식(검사 실적) | 원인 후보·권장 조건과 판정 | QUA-010·040(연계 조회, 다음 버전), QUA-020 |
| 고객 클레임 | QMS 또는 영업 시스템(CRM) | 엑셀 양식(클레임 목록) | 로트 역추적 결과 | QUA-030 |
| 정비 오더·이력·예방 정비 계획 | CMMS·EAM | 엑셀 양식(정비 오더, 예방 정비 계획) | AI 결과와 오더의 연결 | MNT-010 진행 중인 정비, MNT-011 정비 이력(연계 조회). 정비 요청·처리·이력·계획 메뉴는 두지 않음(D-66) |
| 에너지 계량 | EMS·계량기 | 엑셀 양식(일·시간 사용량) | 낭비 탐지 | ENG-010·020 |
| 단가·원가 | ERP | SET-020 입력 | 적용 시작일과 변경 이력 | SET-020 |
| AX 투자비·운영비 | ERP 예산(예산 관리는 범위 밖) | SET-020 입력 | ROI 계산에 쓰는 몇 개 항목 | EXE-020 |

QUA-030(클레임·로트 추적)의 처리 단계는 유지하고 확장성(원본 시스템 연계 또는 엑셀 업로드 후 이 화면에서 처리)으로 소개한다. 정비 요청·처리는 설비관리 시스템의 업무라 두지 않는다(D-66).

## 7. DB 모드 저장 구조 (D-75)

같은 가상 데이터를 두 방식으로 읽는다. 화면·계산 함수·PDF는 바뀌지 않는다.

| 모드 | 데이터 위치 | 실행 | 쓰는 곳 |
| --- | --- | --- | --- |
| DB 모드(기본) | PostgreSQL(기록·기준정보, 스키마 `ax`), InfluxDB 2.7(시계열) | `npm run dev`, `npm run serve:db` | 시연 PC, 고객사 설치 시연 |
| 파일 모드 | `public/mock/*.json` | `npm run dev:file`, `npm run build`, `npm run build:artifact` | 테스트, 공개 링크(아티팩트) |

흐름: `npm run gen:data`(고정 시드, `public/mock`) → `npm run db:seed`(두 DB에 적재) → 데이터 API(`npm run api`, Node.js) → 브라우저. API의 `GET /api/data/<경로>`는 파일 모드의 `mock/<경로>`와 같은 문서를 DB에서 다시 만들어 돌려준다. `npm run db:verify`가 55개 문서 전부를 원본과 값·순서까지 비교한다.

### 7.1 PostgreSQL (데이터베이스 `ax_demo`, 스키마 `ax`, D-79)

테이블 정의는 `server/db/schema.ts` 하나에서 DDL·적재·조회를 모두 만든다. 검토용 DDL은 `npm run db:ddl`이 `db/postgres/schema.sql`로 쓴다. 연결은 `search_path=ax`로 열어 같은 서버의 다른 시스템(DSTD 등) 테이블과 섞이지 않는다.

| 구분 | 테이블 |
| --- | --- |
| 기준정보 | `site`(+`site_energy`), `line`, `equipment`, `sensor`(정상 범위 `normal_min`·`normal_max`), `product`(+`product_line`), `mold`, `customer`, `collector`(+`collector_equipment`), `app_user`(+`app_user_site`) |
| 단가·설정 | `unit_cost`(+`unit_cost_version`), `app_document`(AX 기준선·투자비, 데이터 목록 원문 JSON) |
| 생산·품질 | `production_shift`, `lot`, `delivery`, `claim`(+`claim_lot`, `claim_log`) |
| 설비·이벤트 | `downtime_event`, `work_order`(+`work_order_log`), `alert`(+`alert_log`), `collector_status`, `ai_result` |
| 시계열 목록 | `ts_file`(측정값·시작 시각·간격·길이), `ts_series`(태그 조합·배율) |

- 모든 테이블에 `seq`(원본 순서)를 둔다. 목록 안의 목록(사업장 권한, 처리 이력 등)은 자식 테이블(`<부모>_<키>`, `pos`)이다.
- 공정·업종마다 항목이 다른 값(로트 `params`·`defects`, 교대 실적 `defects`, AI 판정 `decision`)은 `JSON` 열로 둔다(키 순서를 지키려고 `JSONB`가 아닌 `JSON`).
- 시각은 사업장 현지 시각(KST)을 `TIMESTAMP(0)`로, 날짜는 `DATE`로 둔다. 금액은 `BIGINT`.

### 7.2 InfluxDB 2.7 (조직 `ax-demo`)

공용 Windows 서버(D-85)처럼 InfluxDB가 없으면 `AX_TS_STORE=postgres`로 같은 점을 PostgreSQL 표 `ts_point`(버킷, 측정값, 범위, 태그, 시각, 값)에 둔다. 문서는 어느 쪽이든 같다(`db:verify`).

| 버킷 | 측정값 | 태그 | 필드 | 간격 | 원본 파일 |
| --- | --- | --- | --- | --- | --- |
| `ax_energy` | `energy_hourly` | `site`, `line`, `carrier`(electricity·compressedAir·lng) | `value`(kWh·Nm³) | 1시간 | `energy/hourly-*` |
| `ax_energy` | `energy_15m` | 같음 | 같음 | 15분 | `energy/quarter-*` |
| `ax_sensor` | `sensor_hourly` | `site`, `equipment`, `signal` | `value`(실제 단위) | 1시간 | `sensors/hourly-*` |
| `ax_sensor` | `sensor_minute` | `equipment`, `signal` | `value` | 1분 | `sensors/minute-*` |

- 값은 실제 단위로 저장하고(정수 ÷ 배율), API가 화면 형식(정수 배열 + 배율)으로 되돌린다.
- 값이 없는 칸은 점을 쓰지 않는다. API는 빈 칸을 `null`로 돌려주고 화면은 미수신으로 표시한다(0이 아님).
- 시연은 1시간·15분 집계값을 바로 적재한다. 고객사 설치에서는 원시 수집값(초·분)을 받아 InfluxDB 작업(task)으로 15분·1시간 집계를 만든다. 15분은 최대수요전력(피크) 계산 단위라 필수다.
- 보존 기간: 시연 버킷은 무기한. 고객사 설치 기준안은 원시값은 학습 대상 설비·신호만 장기 보관, 15분·1시간 집계는 영구 보관으로 두고 파일럿에서 정한다.

### 7.3 실행

```
npm run db:up       # 로컬 PostgreSQL 16, InfluxDB 2.7 컨테이너 (db/docker-compose.yml). 공용 서버는 docs/deploy.md
npm run db:seed     # 표·버킷을 지우고 다시 적재 (약 10초)
npm run db:verify   # DB에서 다시 만든 문서 = 생성 파일 확인
npm run db:reset-state  # 화면 처리 기록만 초기화
npm run api         # 데이터 API :8787
npm run dev         # 화면 :5174 (DB 모드, /api는 API로 전달)
npm run serve:db    # DB 모드로 빌드(dist-db, mock 파일 없음)해 API 서버 한 곳(:8787)에서 화면까지 제공
```

- 연결 값은 `server/config.ts`의 기본값(시연용 값)을 쓰고 환경 변수 `AX_PG_*`, `AX_INFLUX_*`, `AX_API_PORT`로 바꾼다. 고객사 설치에서는 반드시 바꾼다.
- DB나 API가 내려가 있으면 화면은 빈 화면 대신 "데이터베이스에서 기준정보를 읽지 못했습니다"와 원인, 조회 버튼을 보인다. 상단 바에는 "가상 데이터 · DB 연동"을 표시한다.

### 7.4 화면 처리 기록 (D-77)

화면에서 처리한 기록은 DB 모드에서 PostgreSQL에 저장되어 모든 사용자·브라우저가 같은 상태를 본다. 파일 모드에서는 지금처럼 브라우저 저장소다.

| 처리 기록 묶음(`state_key`) | 화면 | 조회용 뷰 |
| --- | --- | --- |
| `ai-decisions` | AI 결과 채택·기각 (QUA-020, MNT-011, OPS 등) | `v_ai_decision` |
| `alert-changes` | 알림 확인·조치·닫기 (COM-020, 알림 센터) | `v_alert_current` |
| `work-orders` | AI 결과에서 만든 정비 요청과 단계 | `v_work_order_current` |
| `claims` | 클레임 단계 처리 (QUA-030) | `v_claim_current` |
| `versions`, `records.<데이터>` | 단가·기준정보 수정 (SET-020 등) | — |
| `change-log`, `audit-log` | 변경 이력, 감사 기록 | `v_change_log`, `v_audit_log` |
| `industry`, `hmi-screens` | 업종 템플릿(SET-010), 화면 디자이너 편집본·게시본(SET-080) | — |
| `demo-recs`, `demo-findings`, `demo-tasks` | 시연 공장 개선 제안 판정(DMO-090), 원인 후보·권장 조건 판정(DMO-050·060), 개선 과제(DMO-100) (D-82) | — |
| `demo-investigations`, `demo-tagmeta` | 시연 공장 AI 선제 조사 채택(고른 권장 조치)·기각(사유)(DMO-120), 태그 메타정보의 사람 수정·확정·약어 사전 추가와 변경 기록(DMO-140) (D-83) | — |

- `app_state`: 묶음마다 덧씌우기 문서 1개(JSON)와 판 번호(`version`), 저장한 사용자(`saved_by`). `app_state_history`: 저장할 때마다 1행(초기화는 `body` NULL).
- `v_processing_log`: 알림·정비 오더·클레임·AI 결과의 처리 이력을 한 표로 본다(대상, 시각, 사용자, 처리, 메모).
- `assistant_log`: AI 도우미 질문 기록(D-78). 질문, 사용자·사업장, 처리 경로(rule·llm·table·guide·scope·error), 호출한 도구와 인자(JSON), 응답 검증 결과, 답, 응답 시간. `db:reset-state`에서는 남고 `db:seed`에서 지워진다.
- 저장 방식: 화면은 바로 바뀌고 저장은 순서대로 나간다. 다른 사람이 먼저 저장해 판 번호가 다르면 최신 기록을 받아 이번 변경을 그 위에 다시 적용해 저장한다(최대 3회). 저장에 실패하면 "처리 기록을 데이터베이스에 저장하지 못했습니다"를 띄우고, 다시 열면 DB 상태로 돌아간다. 창으로 돌아오면 다른 사람의 처리를 다시 읽는다.
- 기록 안의 시각은 시연 현재(2026-09-30 14:30, D-12)이고, `saved_at`만 실제 저장 시각이다.
- 사용자 구분은 가상 로그인의 사용자 id다. 인증은 없다(고객사 설치에서 사내 인증과 연동).
- 로그인한 사용자 선택과 AI 도우미 대화 기록은 브라우저마다 다른 것이 맞아 브라우저 저장소에 둔다.
- 초기화: `npm run db:reset-state`(처리 기록만), `npm run db:seed`(전부 다시 적재). 이력 테이블은 `db:reset-state`에서는 남고 `db:seed`에서는 지워진다.

## 8. 소재 시연공장 (D-80)

가상 회사의 사업장과 별도인 시연 공장이다. 전사 합산·사업장 선택에 들어가지 않는다.

| 항목 | 내용 |
| --- | --- |
| 정의 | `config/demo-plant.json`: 구역 2개(고무 시트 카렌다 1라인 `CAL1`, PVC 컴파운드 배합 `CMP1`), 설비 20대의 3D 배치(m), 설비별 태그 연결, 가상 태그 52개, 시나리오 4개 |
| 태그 이름 | `<구역>.<설비>.<신호>.<PV/SV>` (예: `CAL1.WR01.REAR.TEMP.PV`). 실제 현장 태그를 쓰지 않는다 |
| 이력 | `demo/tags-minute.json`: 현재(2026-09-30 14:30)까지 24시간, 1분 값 1,441개 × 태그 52개, 정수 × 배율 10. 수집 중단 칸은 `null`(미수신) |
| 라인 정지 | 카렌다 1라인의 와인더 속도(`CAL1.WD01.SPEED.PV`)와 반바리 혼련시간(`CAL1.BB01.MIXTIME.PV`)은 정지 기록(`demo/cal1-stops.json`, MES 비가동과 짧은 정지)이 있는 동안 0이다. 그래서 3D 화면·통합 분석·AI 선제 조사·질의응답이 같은 정지(예: 13:50부터 설비 고장)를 보인다. 생성 순서: 통합 분석 데이터 → 1분 이력 |
| DB | InfluxDB 버킷 `ax_sensor`, 측정값 `demo_tag_minute`, 태그 `plant`·`tag`. 목록은 PostgreSQL `ts_file`·`ts_series` |
| 시나리오 | DMP-SC1 워밍롤 후단 온도 +7.5 ℃(13:40부터, 주의), DMP-SC2 냉각롤 온도 수집 중단(14:05부터, 미수신), DMP-SC3 CaCO3 B 계량 108 %(12:00부터, 주의), DMP-SC4 난연제 B 재고 300 kg 미만(참고), DMP-SC5 와인더 속도 수집 일시 중단(04:12~04:31, 19분 미수신, D-81). 미수신 시나리오는 `to`가 있으면 그 시각 전까지만 비운다 |
| 판정 | `src/data/demoPlant.ts`: 온도 설정 편차 5 ℃ 초과 주의·10 ℃ 초과 긴급, 계량 설정의 105 % 초과 주의·110 % 초과 긴급, 혼련시간 설정+60초 초과 주의, 믹서 속도 설정의 90 % 미만 주의·80 % 미만 긴급(혼련 중), 재고 300 kg 미만 참고 |
| 라이브 트윈 (D-81) | `src/data/demoTwin.ts`: 생산 길이(추정) = 와인더 메인 속도(m/min)를 1분씩 적분(분 i의 값이 그 앞 1분을 덮음). 미수신 분은 0으로 넣지 않고 미수신 분 수로 따로 센다. 시간당 길이는 최근 24개 시각(시 단위), 고른 시각 뒤의 시간은 비움. 롤 교체는 이력 시작부터의 누적 길이가 300 m의 배수를 넘을 때, 롤 지름 = √(코어 300 mm² + 4·길이·두께 2 mm/π)(가상 값). 배치 투하 = 반바리 혼련시간(PV)이 줄어든 분, 투하 뒤 45초 동안 컨베이어 위. 새 파일 없음 |

### 8-1. 설비 통신 관제 데이터 (D-84)

가상 회사 4개 사업장의 수집 장치 16대에 딸린 통신 노드와 이벤트다. SET-090이 쓴다.

| 파일 | 내용 | DB |
| --- | --- | --- |
| `master/comm-nodes.json` | 노드 178개: 본사 수집 서버 1, 사업장 WAN 라우터 4, 수집 PC 19(이중화 3곳은 A·B 2대, 역할 Active/Standby/단독, 설정 버전, TLS 인증서 잔여일), 설비 통신 끝점 154(통신 방식, 태그 수, 폴링 주기). 주소는 가상 사설 IP | PostgreSQL `comm_node` |
| `events/comm-events.json` | 통신 이벤트 14건(시작·끝 시각, 원래 분류 장애·중단·지연·경고·정보, 대상 노드, 내용, 값). 끝 시각이 없으면 발생 중 | PostgreSQL `comm_event` |
| `events/comm-metrics.json` | 현재까지 24시간, 5분 값 289칸 × 시리즈 220개(`<노드>\|<지표>`: 사업장 `wan`·`loss`, PC `rate`·`backlog`·`cpu`, 설비 `rtt`, 서버 `rate`), 정수 × 배율 10. 값 없음(수집 중단·단절·응답 없음)은 `null` | InfluxDB `ax_sensor`/`comm_5m`, 태그 `scope`·`node`·`metric` |

수집 중단은 `events/collection.json`과 같다: `COL-DGU-MC2-2`와 설비 4대는 14:05부터 값이 없고 화면은 미수신으로 보인다. 상태 대응(장애·중단 → 긴급, 지연·경고 → 주의, 정보 → 참고)은 `src/data/commMonitor.ts`.



### 8.1 카렌다 1라인 통합 분석 데이터 (D-82)

DMO-030~110이 쓰고, 4단계(AI 선제 조사·질의응답·태그 메타정보)가 이어서 쓰는 시연 공장 데이터다. 기준은 `config/demo-plant.json`의 `analytics`(제품 4종, 교대, 정지 사유, 전력 계통, 요금 시간대, 시연용 단가, 공정 태그 연결, 냉각롤 조건 변경 9/21 06:00).

| 파일 | 내용 | 저장 |
| --- | --- | --- |
| `demo/cal1-lots.json` | 로트 192개(생산일 30일 + 오늘). id `CAL1-yymmdd-NN`, 작업지시, 제품, 시작·종료, 교대, 원료 로트·수분(QMS 수입검사), 생산 kg, 운전 분, 짧은 정지 횟수·분, 배치 수, 반바리 배치당 kWh, `params`(Historian 로트 평균 7개), `quality`(두께 편차 σ, 불량 유형 4종 %; 진행 중 로트는 null), `energy`(계통별 kWh, 시연용 전력 비용) | PostgreSQL `demo_lot`(params·quality·energy는 JSON 열) |
| `demo/cal1-stops.json` | 정지 317건. MES 기록(규격 교체·원료 대기·설비 고장·품질 조정·계획 정비, 진행 중이면 end null)과 Historian 속도 신호로만 찾은 짧은 정지(source `Historian`, lotId) | PostgreSQL `demo_stop` |
| `demo/cal1-process-5m.json` | 공정 태그 8개(`CAL1.CL01.ROLL2.TEMP.PV`, `CAL1.CR01.CENTER.TEMP.PV`, `CAL1.WD01.SPEED.PV`, `CAL1.BB01.TEMP.PV`, `CAL1.BB01.MIXTIME.PV`, `CAL1.MR01.FRONT.TEMP.PV`, `CAL1.WR01.FRONT.TEMP.PV`, `CAL1.WR01.REAR.TEMP.PV`)의 5분 평균 8,742칸, 정수 × 배율 10. 냉각롤은 14:05부터 null(미수신, DMP-SC2) | InfluxDB `ax_sensor` / `demo_process_5m`, 태그 `plant`·`tag` |
| `demo/cal1-energy-15m.json` | 라인 전력 계통 5개(bb 반바리, heat 롤 가열, chill 칠러, drive 구동, base 공용)의 15분 평균 kW 2,914칸, 배율 10 | InfluxDB `ax_energy` / `demo_energy_15m`, 태그 `plant`·`circuit` |

- 계산: `src/data/demo/analytics.ts`(로트 표, 일 집계, OEE·손실, η²·Pearson 요인 순위, 골든 로트, 기준선 OLS, 낭비, 제안 R1~R8, 현재 운전 조건), `src/data/demo/tasks.ts`(개선 과제). 분 단위 전력은 15분 평균을 펼쳐 쓰고, 로트 전력은 생성 시 분 단위로 적산한 값을 쓴다.
- 처리 기록: `demo-recs`(제안 판정), `demo-findings`(원인 후보·권장 조건 판정), `demo-tasks`(개선 과제) — DB 모드 `app_state`.

### 8.2 AI 선제 조사·질의응답·태그 메타정보 (D-83)

DMO-120·130·140은 위 데이터를 그대로 쓰고, 새로 만든 파일은 태그 목록 샘플 하나다.

| 파일 | 내용 | 저장 |
| --- | --- | --- |
| `demo/tag-list-sample.json` | DMO-140 샘플 자료: 정리되지 않은 Historian 태그 내보내기 60행(가상 태그 52개 + 전력 계통 5개 + 목록에만 있는 태그 2개 + 중복 1행). 열은 업로드 양식과 같다(`tag_name`·`description`·`unit`·`data_type`·`zero`·`span`·`scan_sec`·`point_source`·`status`). 이름은 위치에 따라 점·밑줄·하이픈·소문자·약어(TMP, SPD, RR, SP)·옛 설비 코드(WR1, BNB)를 섞었고, 단위 표기(degC·℃·DEGC·빈칸), 빈 설명(가소제 계량부), 숫자 오류(span `n/a`), 알 수 없는 형식(`Double`)이 일부러 들어 있다. `historian`은 목록 이름 → 시연 Historian 시계열(태그 id 또는 `energy:<계통>`, 없으면 null). 생성: `scripts/gen-data/demo-tag-list.mjs`, 목록에만 있는 태그는 `config/demo-plant.json` `tagListSample.extraTags` | PostgreSQL `app_document`(문서 통째, WHOLE_DOCS) |

- AI 선제 조사(`src/data/demo/investigate.ts`): 지금(14:30) 데이터에서 감지 6건을 계산한다 — 라인 정지(MES 진행 중 비계획 정지 + Historian 5분 속도·반바리 온도 + EMS 정지 중 가열), 워밍롤 후단 편차(1분 값, 주의 5 ℃), 냉각롤 미수신(1분·5분 값, 같은 라인 다른 태그와 비교), CaCO3 B 과투입(1분 계량 배치의 마지막 값 ÷ 설정), 재가동 수요 피크(지난 30일 30분 이상 정지 뒤 첫 15분 수요의 중앙값 vs 재가동 외 최대, DMO-070과 같은 기준), 난연제 B 재고(직선 추세로 소진 시각). 보고서는 도구 호출 단계, 요약, 가설(유력·가능·배제), 영향, 금액(정지 손실 = 직전 로트 생산 속도 × 정지 분 × 시연용 마진 + 정지 중 가열 비용 → 추정, 피크 = 초과 kW × 기본요금 → 잠재), 권장 조치, 확인하지 못한 것, 신뢰도. 판정은 `demo-investigations`.
- 질의응답(`src/data/demo/qna.ts`): 규칙 해석기가 질문 유형(상태, 정지, 불량 요인, 로트, 태그, 설비, 미수신, 재고, 계량, 피크, 원단위, 최적 조건, OEE, 범위 밖)을 고르고 위 계산 함수로 답한다. 질문 기록은 브라우저 저장소 `demo-qna`(처리 기록 아님, D-59와 같이 답은 매번 계산).
- 태그 메타정보(`src/data/demo/tagMeta.ts`, 코드 목록·항목·약어 사전 `config/tag-meta.json`): 올린 CSV는 브라우저에서 읽고 검사해 이 브라우저 저장소 `demo-tagmeta-upload`에만 둔다(서버로 보내지 않음). 값 통계는 목록 이름으로 찾은 시계열의 최근 24시간 1분 값(전력 계통은 최근 96개 15분 값)이고 미수신은 0으로 세지 않는다. 사람의 수정·확정·사전 추가·변경 기록은 `demo-tagmeta`.
