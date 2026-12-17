# AgentFlow

A free, n8n-style visual builder for AI agents, running on local Ollama and saving to your own
Google Drive. See [PLAN.md](PLAN.md). This is **Phase 1**: canvas, Google sign-in, save/load in Drive,
and a GitHub Pages deploy.

## Run locally (from the E: drive)
```powershell
$env:Path = "E:\AI-Companion\node;$env:Path"
$env:npm_config_cache = "E:\AgentFlow\.npm-cache"
cd E:\AgentFlow
npm install
npm run dev
```
Open http://127.0.0.1:5173. The canvas, JSON import and export work without Google.

### Editing
- Drag a node from the left palette onto the canvas (click adds it too). Works with touch.
- Drag nodes to move them. Drag from a node's right dot to another node's left dot to connect;
  self-links, duplicates and loops are refused.
- Shift+drag (or turn on **Box select**) to select several nodes; drag one to move them all;
  Delete key or **Delete selected** removes them.
- Drop a workflow `.json` file anywhere on the page to import it.

## Owner setup (you do these yourself)

### 1. Google Cloud OAuth client (in the dedicated project Google account)
1. https://console.cloud.google.com → create a project (e.g. `agentflow`).
2. **APIs & Services → Library** → enable **Google Drive API**.
3. **OAuth consent screen**: External, add the `.../auth/drive.file` scope, add the project account
   as a test user. (Testing mode is fine; tokens last 1 hour.)
4. **Credentials → Create credentials → OAuth client ID → Web application**.
   **Authorized JavaScript origins**:
   - `http://127.0.0.1:5173`
   - `http://localhost:5173`
   - `https://<your-github-user>.github.io`

   No redirect URIs are needed. Ignore the client secret: it is never used.
5. Copy `.env.example` to `.env.local` (gitignored) and set `VITE_GOOGLE_CLIENT_ID`. Restart `npm run dev`.

Workflows are saved as JSON in a Drive folder named `AgentFlow`. The `drive.file` scope only lets the app
see files it created. The access token lives in browser memory only.

### 2. GitHub repo and Pages
1. Create an empty repo on GitHub (e.g. `agentflow`). Then:
   ```powershell
   git remote add origin https://github.com/<you>/agentflow.git
   git push -u origin main
   ```
2. Repo **Settings → Pages → Source: GitHub Actions**.
3. Repo **Settings → Secrets and variables → Actions → Variables** → add `GOOGLE_CLIENT_ID`
   (it is public by design, so a variable is fine).
4. Each push to `main` deploys to `https://<you>.github.io/agentflow/`.

## Secrets
Never commit `.env.local`, `rclone.conf` or any vault file; `.gitignore` covers them. Run
`git diff --cached` before each commit.
