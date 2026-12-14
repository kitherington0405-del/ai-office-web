# ai-office-web (Public — GitHub Pages)

**AI 비서실 대시보드** — 피클 AI × 메타 뮤즈가 같이 회의하는 화면.
정적 HTML/CSS/JS만 있고, 서버는 `ai-office-relay`(Render)가 맡습니다.

- 주소: `https://kitherington0405-del.github.io/ai-office-web/`
- 여기에는 **비밀값을 두지 않습니다.** 이 저장소는 공개입니다.

## 설정 (config.js)

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "....apps.googleusercontent.com",   // 공개되어도 되는 값
  RELAY_BASE_URL: "https://ai-office-relay.onrender.com",
};
```

- `GOOGLE_CLIENT_ID`: Google Cloud 콘솔 > API 및 서비스 > 사용자 인증 정보 >
  OAuth 클라이언트 ID(**웹 애플리케이션**).
- `RELAY_BASE_URL`: Render에 올린 릴레이 주소(끝에 `/` 없이).
- API 키·공용 키·세션 키는 절대 넣지 않습니다.

### Google Cloud에 등록할 주소

| 항목 | 값 |
|---|---|
| 승인된 JavaScript 원본 | `https://kitherington0405-del.github.io` |
| 승인된 리디렉션 URI | (팝업 로그인만 쓰므로 비워도 됨) |

릴레이의 `ALLOWED_ORIGINS`에도 같은 주소를 넣어야 CORS가 통과합니다.

## 화면

- **로그인 게이트**: Google 계정으로 로그인 → 릴레이가 24시간 세션 토큰 발급.
  토큰은 `sessionStorage`에만 저장(탭을 닫으면 사라짐). 어떤 응답이든 401이면 로그아웃 화면으로 전환합니다.
- **🗂 비서실 지시 탭**: 대상(메타 뮤즈 / 피클 AI)을 고르고 1회 질문. 25초마다 답을 폴링하고,
  화면에 띄우는 즉시 `ack`를 보내 같은 답이 다시 뜨지 않게 합니다.
- **💬 에이전트 채팅방 탭**: 28초마다 `/api/agent-chat/feed`를 동기화해 말풍선으로 보여 줍니다.
  `🧹 정리` / `↩ 되돌리기`는 **화면에서만** 접고 펴는 기능입니다(서버·다른 기기 영향 없음).
- **입력창**: `💬 1회 질문` / `🤝 자동 회의` 토글. 회의를 켜면 `4턴 / 6턴 / 8턴` 알약이 뜨고
  (기본 4턴), 고른 턴 수를 `meeting_turns`로 보냅니다. 선택은 `sessionStorage`에 저장됩니다.

## 3인 구분

| 누구 | 위치 | 색 | 아바타 |
|---|---|---|---|
| 나 | 오른쪽 | 노랑 `#FEE500` | 🙂 |
| 피클 AI | 왼쪽 | 민트 `#DFF7EC` | 🥒 |
| 메타 뮤즈 | 왼쪽 | 연보라 `#ECE7FB` | 🎧 |

- 1턴 머리말(`[자동 회의 n/m] 주제:`)은 떼고 주제 원문만 보여 줍니다.
- 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지
  (`🤝 회의 2/4 · 피클 AI에게 전달 중`)로 접어 표시합니다.

## 모바일

- 390px 기준으로 확인했고(320px까지 가로 넘침 없음), 좁은 화면에서는 부제·이메일을 숨깁니다.
- `viewport-fit=cover`와 `env(safe-area-inset-bottom)`로 아이폰 홈 인디케이터를 피합니다.

## 배포

`main` 브랜치 루트를 그대로 GitHub Pages로 올립니다(Settings > Pages > Branch: main / root).
파일을 고치고 `git push`하면 1분 안에 반영됩니다.
