# 공용 서버 배포 (172.30.162.128, D-79)

ax-prototype을 데이터 딕셔너리(DSTD)와 같은 서버에 올린다. PostgreSQL은 같이 쓰고, WAS 포트와 데이터베이스·스키마는 나눈다. DSTD 사이트는 지금처럼 별도로 유지하고 건드리지 않는다.

| 구성 | DSTD | ax-prototype |
| --- | --- | --- |
| WAS 포트 | (기존) | **8787** (`AX_API_PORT`) |
| PostgreSQL | 기존 데이터베이스 | 같은 서버, 데이터베이스 `ax_demo`, 스키마 `ax`, 계정 `ax_app` |
| 시계열 | — | InfluxDB 2.7 (도커, 8086) |
| 로컬 LLM | — | Ollama (선택, 11434). 없으면 AI 도우미는 규칙 기반으로만 답한다 |
| 주소 | (기존) | `http://172.30.162.128:8787/` |

이 문서는 서버가 Linux(systemd)라고 가정한다. 사내망 서버라 클라우드 세션에서는 접속할 수 없고, 서버나 같은 망의 PC에서 실행한다. 실제 서버의 OS·PostgreSQL 버전·사용 중인 포트는 배포 전에 확인한다.

## 1. 사전 확인

```bash
psql --version                 # PostgreSQL 12 이상
node --version                 # 22.18 이상 (TypeScript 서버를 node로 바로 실행)
docker --version               # InfluxDB 컨테이너용
ss -ltnp | grep -E ':8787|:8086'   # 비어 있어야 함 (DSTD가 쓰는 포트와 겹치지 않는지)
```

## 2. PostgreSQL 준비 (DBA, 한 번)

DSTD 데이터베이스와 섞이지 않게 전용 계정과 데이터베이스를 만든다.

```sql
CREATE ROLE ax_app LOGIN PASSWORD '<비밀번호>';
CREATE DATABASE ax_demo OWNER ax_app ENCODING 'UTF8' TEMPLATE template0;
\c ax_demo
CREATE SCHEMA ax AUTHORIZATION ax_app;
```

- 데이터베이스를 따로 만들 수 없으면 DSTD 데이터베이스 안에 스키마 `ax`만 만들고 `AX_PG_DATABASE`를 그 데이터베이스로 둔다. 모든 테이블·뷰가 `ax` 스키마에만 생기므로 DSTD 테이블과 겹치지 않는다.
- WAS가 같은 서버에서 붙으므로 `pg_hba.conf`는 `localhost` 접속만 허용하면 된다.
- `npm run db:seed`는 `ax` 스키마의 테이블을 지우고 다시 만든다. 다른 스키마는 건드리지 않는다.

## 3. 설치

```bash
sudo useradd --system --create-home axapp
sudo git clone https://github.com/hakseok/ax-prototype.git /opt/ax-prototype
cd /opt/ax-prototype && sudo git checkout <배포 브랜치>
sudo chown -R axapp: /opt/ax-prototype
sudo -u axapp npm ci

sudo mkdir -p /etc/ax-prototype
sudo cp deploy/ax-prototype.env.example /etc/ax-prototype/ax-prototype.env
sudo chmod 600 /etc/ax-prototype/ax-prototype.env      # 비밀번호·토큰을 실제 값으로 고친다
```

InfluxDB (토큰은 env 파일의 `AX_INFLUX_TOKEN`과 같게):

```bash
AX_INFLUX_TOKEN=<토큰> AX_INFLUX_PASSWORD=<비밀번호> docker compose -f db/docker-compose.yml up -d influxdb
```

`db/docker-compose.yml`의 `postgres` 서비스는 로컬 시연 PC용이다. 공용 서버에서는 띄우지 않는다.

## 4. 데이터 적재와 빌드

```bash
cd /opt/ax-prototype
set -a; . /etc/ax-prototype/ax-prototype.env; set +a
npm run db:seed      # 가상 데이터를 PostgreSQL(ax)·InfluxDB에 적재 (약 10초)
npm run db:verify    # 55개 문서가 원본과 같은지 확인
npm run build:db     # 화면 빌드 → dist-db/ (WAS가 같은 포트에서 제공)
```

## 5. 서비스 등록

```bash
sudo cp deploy/ax-prototype.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now ax-prototype
curl -s http://localhost:8787/api/health     # {"postgres":true,"influxdb":true,...}
sudo firewall-cmd --add-port=8787/tcp --permanent && sudo firewall-cmd --reload   # 방화벽을 쓰는 경우
```

브라우저에서 `http://172.30.162.128:8787/`을 연다. 상단 바에 "가상 데이터 · DB 연동"이 보이면 된다.

## 6. 갱신

```bash
cd /opt/ax-prototype && sudo -u axapp git pull && sudo -u axapp npm ci
sudo -u axapp npm run build:db && sudo systemctl restart ax-prototype
```

- 데이터 생성이나 `server/`가 바뀐 경우에만 `npm run db:seed && npm run db:verify`를 다시 한다. 재적재하면 화면 처리 기록(`app_state`)도 지워진다.
- 화면 처리 기록만 지우려면 `npm run db:reset-state`.

## 7. 확인하지 못한 것

- 서버 OS, PostgreSQL 버전, DSTD가 쓰는 포트·데이터베이스 이름 (데이터 딕셔너리 세션 기록을 이 세션에서 볼 수 없었다)
- 서버에 Docker·Node 22.18 이상이 있는지, Ollama를 둘지
