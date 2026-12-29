# Threave

**Run coding agents and local AI together. Follow the work from your laptop or phone.**

Threave is a self-hosted workspace for **Codex, Claude Code, OpenCode, Pi, and local models**. Give one agent the lead, choose its preferred workers, and open any child session to see what happened. The server keeps running when you close the browser.

[Get started](#get-started) · [Use local AI](#use-local-ai) · [Watch the 33-second tour](site/assets/showcase-tour.mp4) · [Mobile setup](https://threave.io/mobile/) · [Releases](https://github.com/threave-io/threave/releases)

![Atlas release review with 20 delegated sessions and a contextual inspector in Midnight](site/assets/showcase-atlas-midnight.png)

*The synthetic Atlas project in Midnight. Compare [Paper](site/assets/showcase-atlas-paper.png) and [Forest](site/assets/showcase-atlas-forest.png).*

**[New in 0.24](docs/releases/v0.24.0.md)** · Open [Work](site/assets/showcase-atlas-work.png) to compare live execution with the lead’s report. Check [Inbox](site/assets/showcase-atlas-inbox.png) for questions and approvals, then inspect commands, files and context beside the conversation.

## One task, several agents

Suppose you're fixing a bug in a Rust API and its JavaScript client. Start a session with Codex or Claude Code and give it this task.

> Trace why an empty result becomes an error. Give one worker the Rust handler and another the JavaScript parser. Ask each for a regression test. Review both suggestions, apply the fix, and run the tests.

Open **Subagents** when you create the session. Choose a provider and model, set the concurrency limit to two, and select **Encouraged** and **Prefer Threave**. Save those settings as your browser default to reuse them across projects.

- **Choose the right worker.** Use a coding agent for tasks that need repository access. Choose **Direct** to have a local model draft code from the source the lead supplies.
- **See what each worker did.** Open a child session to inspect its messages, tool calls, output, and final report. Children share the parent's workspace by default, so give parallel editors separate files.
- **Step away and come back.** Queue a follow-up, answer a permission request from your phone, or search past sessions for a decision. Threave stores session history in SQLite and replays it when you reconnect.
- **Try the result.** Browse files and use the workspace console. On macOS and Linux, a [hosted preview](docs/hosted-previews.md) can keep a development server running after the agent finishes.

The lead decides how to split the work. Threave enforces concurrency limits and **Disabled** mode for new Threave children. Preferences for a provider's built-in subagents are instructions to the lead.

## Get started

Install and sign in to any coding CLI you want to use, or [connect a local model](#use-local-ai). Threave looks for installed CLIs on `PATH`.

On macOS, install with Homebrew and start Threave from your project directory.

```sh
brew install threave-io/tap/threave
threave serve --open
```

On **macOS, Linux, or Windows**, you can also [download the latest release](https://github.com/threave-io/threave/releases/latest). Extract the archive and run `./threave serve --open` or `.\threave.exe serve --open` on Windows. The web interface is built into the executable.

The browser opens at [127.0.0.1:8080](http://127.0.0.1:8080). Choose **New session**, pick an agent, and check **Workspace**. It starts in the server's working directory. Click the path to browse folders, or start the server with `--workspace` and additional `--workspace-root` flags.

Enter a task, review the permissions offered by the agent, and select **Create and start**. For a first task, open **Guide** on Home and choose **Review a diff** or **Audit a layout**. You can edit either prompt before sending it.

**Home** and **Inbox** show requests waiting for you separately from unread results. A parent session’s **Work** tab lets you open a child and return to the same selection. Reported stages link to the parent’s evidence. A completed run alone cannot tell you whether the work shipped.

### Run in the background on macOS

For an always-on Homebrew service, stop any foreground instance first. The service defaults to port **15173** and reads `$(brew --prefix)/etc/threave/threave.env`.

```sh
brew services start threave-io/tap/threave
open http://127.0.0.1:15173
export THREAVE_API_URL=http://127.0.0.1:15173
```

The export points CLI commands in this shell at the background service. After editing the service configuration, let active runs finish before restarting it.

## Use local AI

**Direct is experimental.** It connects Threave to one OpenAI-compatible model server, such as a local llama.cpp server running Qwen. You supply the endpoint. Threave requests its model list from `/v1/models` and streams replies from `/v1/chat/completions`.

If your model server listens on port 8081, this command connects Threave to it.

```sh
THREAVE_DIRECT_BASE_URL=http://127.0.0.1:8081/v1 threave serve --open
```

Or put these settings in the service's environment file. Only the URL is required. Replace the example values with your server's address, model ID, and key file as needed.

```dotenv
THREAVE_DIRECT_BASE_URL=http://127.0.0.1:8081/v1
# THREAVE_DIRECT_MODEL=my-model
# THREAVE_DIRECT_API_KEY_FILE=/absolute/path/to/private-key-file
```

For a standalone server with no `--config`, `THREAVE_CONFIG`, or Direct environment settings, Threave reads `~/.config/threave/direct.env` at startup. Check available models from another terminal with `threave agents options direct --json`.

| What you want | What to select |
| --- | --- |
| Ask a local model a question or paste code for review | **Agent → Direct**, then choose a model |
| Have a coding agent delegate focused tasks locally | Choose a coding agent, then **Subagents → Preferred worker → Direct** |

Direct sees the prompt and recent conversation. It has no shell, file access, or subagents. The lead supplies context, reviews the response, applies changes, and runs tests. A cloud-based lead still sends its own context to its provider, even when the worker runs locally.

## Follow a run from the terminal

With Threave running, start a task and keep the returned `run_id` to follow that exact run.

```sh
threave run --agent codex --title "Trace empty results" \
  --prompt "Find where an empty result becomes an error. Report the file and line." \
  --detach --json

threave runs watch RUN_ID
threave runs report RUN_ID --json
```

Inside a managed session, the lead can use the same CLI. This command creates a linked child using the session's preferred worker and workspace.

```sh
"$THREAVE_BIN" run --title "Draft regression tests" --prompt-file task.md --detach --json
```

Use `threave sessions read <session-id>` to mark a session read or `threave sessions read --all` for all unarchived sessions. Read positions are shared by clients on the same server. Open clients refresh unread indicators on focus and every ten seconds while visible. New results still appear as unread. Pending input and approval requests stay open.

To pin a saved user message for future runs, find its session ID and event sequence with `threave search "message text" --session none --format text`. For example, if the user message is event 42, use the same number to pin and unpin it.

```sh
threave sessions pin SESSION_ID 42
threave sessions instructions SESSION_ID --format text
threave sessions unpin SESSION_ID 42
```

All three commands return the active instructions in pin order. The default JSON includes the original `message_seq`, the message `text`, and the separate `pin_seq` of the pin event. Unpinning preserves the original message.

Use `threave help` for commands or `threave commands --json` for the machine-readable interface.

## Access from your phone

Keep Threave on your machine and use [Tailscale Serve](https://threave.io/mobile/) to reach it over your private network. Add the HTTPS page to your home screen to reopen the same sessions on your phone.

Use **Session settings → Channels** to pair a private Telegram chat or allow trusted SMS senders to start and resume work through Twilio. [Session channels](docs/channels.md)

**Keep the API private.** Threave has no built-in authentication. Anyone who can reach it may be able to access files and run commands. Do not expose it to the public internet.

<details>
<summary>Configuration and upgrades from Gorchestra</summary>

Use `threave serve --config /path/to/threave.env` to load an environment file. Set `THREAVE_WORKSPACE` and `THREAVE_WORKSPACE_ROOTS` to control available directories. For new installations, `--data-dir` puts SQLite in `threave.db` under that directory. Use `--db` to specify an exact file.

Threave recognizes existing Gorchestra data directories, `gorchestra.db`, `GORCHESTRA_*` settings, and `.gorchestra/host.yaml` preview recipes. The `gorchestra` command remains available. New `THREAVE_*` settings take precedence.

For Homebrew upgrades from Gorchestra, wait for active runs to finish, then stop and unlink the old formula.

```sh
brew services stop jgennari/tap/gorchestra
brew unlink jgennari/tap/gorchestra
brew install threave-io/tap/threave
```

The formula copies the previous service configuration if present. Verify the data directory and workspace roots in `$(brew --prefix)/etc/threave/threave.env` before starting the new service.

</details>

## Build from source

With Go 1.23.5 or newer and Bun 1.3 or newer, run these commands from the repository root.

```sh
bun run build
./dist/threave serve --open
```

The build installs frontend dependencies, embeds the React app, runs Go tests, and produces the executable. Run the frontend tests separately with `cd web && bun run test`.

[Distribution](docs/distribution.md) · [Synthetic demo and screenshots](docs/showcase.md) · [MIT license](LICENSE)
