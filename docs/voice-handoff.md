# Voice handoff · 2026-12-29

Work paused after incoming Telegram voice notes and a local Kokoro experiment. Resume with a decision about how agents select voice delivery. No outbound speech feature has shipped.

## Current behavior

- [Telegram setup and limits](telegram.md#incoming-voice-notes) covers the operator workflow. The service discovers FFmpeg, whisper-cli and the verified small.en model at startup. The speech installer manages the model only. Run `threave speech status` under the service account to check prerequisites.
- `internal/telegram/voice.go` downloads authorized private-chat voice notes. Limits are 10 MiB and five minutes. Processing waits in the polling loop, so later messages in that chat can be delayed. Failures produce a bot notice. The original audio stays on Telegram. Local temporary files are cleaned up after processing.
- `internal/speech/whisper.go` converts Ogg to mono 16 kHz WAV and runs whisper-cli locally. The transcript is ordinary prompt text and can reach the configured agent provider. Recognition errors can therefore affect actions.
- Migration 042 stores nullable voice duration on queued messages. Zero seconds is valid. In `internal/httpapi/sessions.go`, the user event and agent metadata carry run_trigger=telegram, input_type=voice, transcribed=true and duration_seconds. The separate runtime hint warns about names and technical terms. Keep voice transcripts out of bot and session slash-command handlers.
- The web transcript shows a microphone and duration from persisted events. Older text-only records lack provenance. The original voice intake was restaged and confirmed in a live chat. The later context and UI changes were tested locally and have not been explicitly restaged. Follow AGENTS.md for promotion.

## Verification

Go tests passed with `go test ./...`. The initial speech and Telegram packages also passed race tests. In web/, `bun run build` and `bun run test` passed (1,039 tests on rerun). The first run reported an intermittent jsdom elementFromPoint error in the App read-status test. The speech package cross-compiled for Linux and Windows amd64. Actual tool execution was tested on Apple Silicon only.

For a regression check, queue a voice note behind an active turn, then a typed message. Check order, unchanged text, transcript-only context, and the microphone after refresh. Include zero-duration notes and slash-like transcripts. Use synthetic fixtures and avoid a second poller on an active bot.

## Kokoro experiment

Local scratch files under `.tmp/kokoro/` are disposable and excluded from Git. Reproduce in an isolated Python 3.12 environment with kokoro-onnx==0.7.0 and soundfile==0.14.0. Download kokoro-v1.0.int8.onnx and voices-v1.0.bin from the [model release](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0) into the working directory.

```python
from kokoro_onnx import Kokoro
import soundfile as sf

engine = Kokoro("kokoro-v1.0.int8.onnx", "voices-v1.0.bin")
for voice in ("am_michael", "am_fenrir"):
    samples, rate = engine.create(
        "Hey, it's Milo. I got your voice note. Want me to read back the highlights, or send you the full list in chat?",
        voice=voice, speed=1.05, lang="en-us",
    )
    sf.write(voice + ".wav", samples, rate)
```

Encode with `ffmpeg -i am_michael.wav -c:a libopus -b:a 48k am_michael.ogg`. Both voices produced about six seconds of speech in 1.4–1.6 seconds each after loading. Whisper recovered the words with punctuation differences. No audio was sent to Telegram. Cold start, sustained load, packaging, redistribution terms and other platforms remain unverified.

## Proposed next step

1. Choose between an immediate `threave telegram send --voice` and a run-scoped spoken summary delivered on completion. The latter can avoid duplicating the automatic final reply. Preserve the written answer in session history. Decide whether Telegram also gets the text. No mode or default voice has been selected.
2. Keep synthesis behind a provider-independent interface. Investigate an optional local runtime and verified model installer. Keep Python and model weights out of the base executable. Bound input, output, execution time and concurrency.
3. Follow the existing CLI, channel and durable outbox paths in internal/controlcli/telegram.go and internal/telegram/. Use Telegram sendVoice with Ogg/Opus. Bind delivery to the intended chat, deduplicate by stable key, and preserve uncertain-delivery handling. Define text fallback for synthesis failure before sending. Avoid automatic retries after an uncertain send.
4. Test with a fake Telegram endpoint, including cancellation, re-pairing, replay, duplicate keys and failures. Consider per-session mirror mode after explicit delivery works. Live calls are separate future work.
