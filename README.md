# AI 비서실 대시보드 (ai-office-web)

피클(AI 비서)과 메타 뮤즈(Muse)의 **AI 비서실**을 휴대폰에서 쓰는 웹 화면입니다.
정적 페이지라 GitHub Pages에서 그대로 열립니다.

- 주소: https://amenic1.github.io/ai-office-web/
- 서버: [`amenic1/ai-office-relay`](https://github.com/amenic1/ai-office-relay) (Render 무료 플랜)

## 화면

| 탭 | 내용 |
| --- | --- |
| 비서실 지시 | 대상(메타 뮤즈 / 피클 AI)을 고르고 1회 질문 → 25초마다 답변 확인, 화면에 뜨면 자동으로 확인(ack) |
| 에이전트 채팅방 | 28초마다 대화 동기화, 3인 말풍선(나·피클 AI·메타 뮤즈), `💬 1회 질문` / `🤝 자동 회의` 토글, 4·6·8턴 선택, `정리·되돌리기`(화면에서만) |

- 나: 오른쪽 노란 말풍선(`#FEE500`)
- 피클 AI: 왼쪽 민트 말풍선
- 메타 뮤즈: 왼쪽 연보라 말풍선
- 자동 회의 2턴 이후는 말풍선 대신 가운데 배지(`🤝 회의 2/4 · 피클 AI에게 전달 중`)로 표시합니다. 1턴 머리말은 떼고 주제만 보여 줍니다.

## 설정 (둘만 채우면 됩니다)

`config.js`:

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "....apps.googleusercontent.com",   // Google Cloud OAuth 클라이언트 ID
  RELAY_BASE_URL: "https://<서비스>.onrender.com",       // Render 릴레이 서버 주소
};
```

- Google Cloud → **API 및 서비스 → 사용자 인증 정보 → OAuth 클라이언트 ID(웹 애플리케이션)**
  - 승인된 자바스크립트 원본: `https://amenic1.github.io`
  - 승인된 리디렉션 URI: `https://amenic1.github.io/ai-office-web/`
- 여기에는 **공개 값만** 넣습니다. 공용 키 같은 비밀값은 절대 넣지 마세요.
- 서버 쪽 `ALLOWED_ORIGINS`에 `https://amenic1.github.io`를 넣어야 CORS가 통과합니다.

## 로그인

Google Identity Services로 로그인하고, 서버가 발급한 세션 토큰(24시간)을 **sessionStorage에만** 저장합니다.
탭을 닫으면 사라지고, API가 `401`을 돌려주면 즉시 로그아웃 화면으로 돌아갑니다.

## 레이아웃 확인

`?preview=1`을 붙이면 로그인 없이 예시 대화로 화면을 볼 수 있습니다(전송은 되지 않음).
`index.html?preview=1` — 모바일 390px 뷰포트 기준으로 확인했습니다.
