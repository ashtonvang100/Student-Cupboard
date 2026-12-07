# Test Student Cupboard on a phone over 5G

Run this setup on your Mac with a **local test database** and local staff credentials. ngrok forwards one public HTTPS origin to a loopback Vite preview. The preview serves the built React frontend and proxies `/api` to Hono. Both browser requests use the same origin, so this setup needs no CORS allowlist or preflight. PostgreSQL stays local and gets no tunnel. [Vite preview proxy behavior](https://v6.vite.dev/config/preview-options#preview-proxy)

| Service                                                     | Address on the Mac          |
| ----------------------------------------------------------- | --------------------------- |
| Ordinary Vite development server                            | `http://127.0.0.1:5173`     |
| Hono backend                                                | `http://127.0.0.1:3000/api` |
| Phone-testing frontend preview and API proxy                | `http://127.0.0.1:4173`     |
| Isolated project PostgreSQL, if using the combined launcher | `127.0.0.1:55433`           |

## One-time setup

1. Install the npm dependencies from the repository root if needed.

   ```sh
   npm --prefix backend ci
   npm --prefix frontend ci
   ```

2. Install ngrok, sign in to the ngrok dashboard, and copy your account's **agent authtoken**. Run the following on your Mac with your own token. ngrok saves it in your user configuration outside the repository. Keep it private. The ngrok authtoken and the Student Cupboard staff token are separate credentials. [ngrok macOS setup](https://ngrok.com/download/mac-os) · [ngrok configuration locations](https://ngrok.com/docs/gateway/agent/config/index)

   ```sh
   brew install ngrok
   ngrok config add-authtoken '<your-agent-authtoken>'
   ngrok config check
   ```

3. Copy your assigned development hostname from the ngrok dashboard. The examples below use `your-assigned-name.ngrok-free.dev`. Replace it with the exact hostname in both commands. [ngrok CLI quickstart](https://ngrok.com/docs/gateway/endpoints/agent-cli-quickstart)

## Start the Mac services

1. If your local API is already running on port 3000, keep it running. Otherwise, start the combined local app with `npm run dev` from the root, or run `npm --prefix backend run dev` if you manage your local PostgreSQL instance yourself. Verify the backend is connected to your test database before opening the tunnel.

   ```sh
   curl -fsS http://127.0.0.1:3000/api/health
   ```

2. In another terminal at the repository root, allow just your ngrok hostname and start the phone preview. Vite builds the app, serves the built files on loopback port 4173, and uses the existing `/api` proxy. Port 4173 is fixed so the tunnel cannot silently forward to a different port. Restart the preview to rebuild after editing the frontend. [Vite allowed-host configuration](https://v6.vite.dev/config/server-options#server-allowedhosts)

   ```sh
   __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=your-assigned-name.ngrok-free.dev npm run preview:phone
   ```

3. In a third terminal at the repository root, start ngrok. The script disables HTTP inspection for this endpoint. Keep the app, preview, and tunnel running during the test. [ngrok CLI flags](https://ngrok.com/docs/gateway/agent/cli#ngrok-http)

   ```sh
   npm run tunnel:phone -- --url https://your-assigned-name.ngrok-free.dev
   ```

   Copy the public `https://...` URL from ngrok's **Forwarding** line. The frontend is at `https://your-assigned-name.ngrok-free.dev/` and the API base is `https://your-assigned-name.ngrok-free.dev/api`. Leave the app configured with `/api`. You can test the public API from the Mac before switching to your phone.

   ```sh
   curl -fsS https://your-assigned-name.ngrok-free.dev/api/health
   ```

## Test from your phone

1. Turn Wi-Fi off and confirm the phone has a cellular data connection. Open the public HTTPS frontend URL in Safari or Chrome. If ngrok shows an interstitial, choose **Visit Site** before signing in. Keep the Mac online and awake. [ngrok browser interstitial](https://ngrok.com/docs/pricing-limits/free-plan-limits#removing-the-interstitial-page)
2. Enter your local Student Cupboard staff token on the welcome screen. For the combined local app, it is in `.local/staff-token.txt` on the Mac. Sign-in uses the configured `/api` path on the public HTTPS origin. Keep the token private.
3. From **Profile**, open **Staff photo workflow**. Choose **Open live camera**, allow access, and capture a test shelf photo. Check the inline preview and thumbnail, then remove and retake it. Choose a registered storage area. Use the default individual session or select an open session you own and choose one of its areas.
4. Select **Submit photos**. If the connection drops before a receipt appears, keep the same photos and selection and tap **Submit photos** again. After success, open **View saved photo 1**. To verify from another authorized staff browser, sign in and open **Find a saved photo receipt**, enter the receipt ID, and open a saved photo. No provider key is needed.

5. When done, stop ngrok first with `Ctrl+C`, then stop the preview with `Ctrl+C`. Stop the local app separately if desired.

## Update an existing local demo

Keep the current ngrok tunnel, frontend configuration, staff tokens, and PostgreSQL database. From the repository root, apply the additive migration only after confirming the backend points to the local demo database:

```sh
DATABASE_ALLOW_REMOTE=false npm --prefix backend run db:migrate
```

Use the same working directory, environment and launch command you already use for Hono. Restart the backend if it does not watch source changes. Rebuild the frontend with `npm --prefix frontend run build`. If needed, restart Preview with its existing hostname and port, then reload the HTTPS page on the phone.

If the area menu is empty, a demo coordinator can register a test area once through the existing authenticated area API. The command below reads an existing staff token without echoing it. Use the local backend on port 3000 or substitute the existing demo URL.

```sh
read -r -s STAFF_TOKEN
printf 'header = "Authorization: Bearer %s"\n' "$STAFF_TOKEN" |
  curl --config - -fsS http://127.0.0.1:3000/api/inventory/areas \
    -H 'Content-Type: application/json' \
    --data '{"name":"Supervisor demo shelf"}'
unset STAFF_TOKEN
```

Reload the photo workflow to pick the new area. The default session option creates an individual session on the first submission.

## Troubleshooting

### Temporary staff sign-in diagnostics

To include the diagnostics panel in your local phone preview, start it with the build flag and your assigned ngrok hostname. Stop an existing preview first if port 4173 is in use. You can keep the same tunnel running.

```sh
VITE_STAFF_AUTH_DIAGNOSTICS=1 \
  __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=your-assigned-name.ngrok-free.dev \
  npm run preview:phone
```

Reload the ngrok page on your phone, paste the staff token, and submit. **Development sign-in diagnostics** appears below the form and updates on each attempt. It reports input format, backend health, and the last attempted HTTP response for each catalog collection. After a successful check, select **Open Student Cupboard**. Start the preview again without `VITE_STAFF_AUTH_DIAGNOSTICS` to remove the panel from the build.

| Symptom                                                         | What to check                                                                                                                                                                                                       |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ngrok` is missing or reports an authentication error           | Install the agent, run `ngrok config add-authtoken` with your own dashboard token, and run `ngrok config check`.                                                                                                    |
| ngrok reports a connection failure or returns `502`             | Confirm `http://127.0.0.1:4173` opens on the Mac. If 4173 is busy, stop the conflicting process and restart the preview.                                                                                            |
| Vite returns `Blocked request`                                  | Restart `npm run preview:phone` with the exact hostname in `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS`. Enter the hostname without `https://`, a trailing slash, or a port.                                            |
| App opens but the API fails                                     | Open the public `/api/health`. If it fails, check local `/api/health` on port 3000 and verify PostgreSQL. If the browser reports CORS or mixed content, check that the deployed frontend configuration uses `/api`. |
| API calls return HTML or the app reports an unexpected response | Open the ngrok URL directly and accept the interstitial in the same phone browser, then reload the app.                                                                                                             |
| Staff sign-in returns `401` or `403`                            | Use the token configured for this local Hono instance. Reloading the app clears its in-memory token.                                                                                                                |
| Camera is unavailable or a photo is rejected                    | Verify HTTPS, check the phone's camera/site permission, and try a fresh JPEG via the picker. The current scanner allows one to five photos, up to 8 MiB each and 24 MiB combined.                                   |
| Submit stays disabled                                           | Select a registered storage area and make sure at least one valid thumbnail is visible. If saving is in progress, wait for the receipt or an error.                                                                 |
