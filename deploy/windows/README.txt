ax-prototype 서버 패키지 (172.30.162.128, Windows)

내용
- dist-db\      화면 (DB 모드로 빌드)
- server\       데이터 API (Node.js)
- public\mock\  시연용 가상 데이터 (설치 때 PostgreSQL에 적재)
- node\         Node.js for Windows (MIT)
- install.ps1   설치·업그레이드 스크립트

설치·업그레이드 (서버 관리자 PowerShell)
  Expand-Archive D:\incoming\ax-prototype-<버전>.zip -DestinationPath D:\incoming -Force
  powershell -ExecutionPolicy Bypass -File D:\incoming\ax-prototype-<버전>\install.ps1

- 처음 설치: PostgreSQL 관리자(postgres) 비밀번호를 한 번 묻습니다. 저장하지 않습니다.
  계정 ax_app, 데이터베이스 ax_demo, 스키마 ax를 만들고 D:\ax-prototype\ax-prototype.env에 설정을 씁니다.
- 업그레이드: 같은 명령. 설정 파일은 그대로 두고 파일을 바꾼 뒤 시연 데이터를 다시 적재합니다
  (화면 처리 기록은 초기화됩니다. 유지하려면 -SkipSeed).
- 서비스: 작업 스케줄러 "ax-prototype" (부팅 때 시작, 실패 시 재시작), 방화벽 TCP 8787 허용.
- 주소: http://172.30.162.128:8787/
- 로그: D:\ax-prototype\logs\api.log
- 데이터 딕셔너리(DSTD, 8080)와 그 데이터베이스는 건드리지 않습니다.

옵션
  -InstallDir D:\ax-prototype  -PgHost localhost  -PgPort 5432  -PgAdminUser postgres  -Port 8787  -SkipSeed
