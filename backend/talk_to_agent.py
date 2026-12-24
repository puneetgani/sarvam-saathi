"""Talk to your Samvaad agent through this computer's microphone. No phone call
is placed and nothing is recorded in the app. Use headphones, so the agent does
not hear itself. From the backend folder: .venv-talk/bin/python talk_to_agent.py

Needs its own environment, because Sarvam's SDK wants Python 3.11 or newer:
  brew install portaudio
  python3.12 -m venv .venv-talk
  .venv-talk/bin/pip install "sarvam-conv-ai-sdk[all]" python-dotenv
"""
import asyncio
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

from dotenv import load_dotenv
from pydantic import SecretStr
from sarvam_conv_ai_sdk import AsyncDefaultAudioInterface, AsyncSamvaadAgent, InteractionConfig, InteractionType, Role
from sarvam_conv_ai_sdk.messages.types import UserIdentifierType

from app.agent import call_language, on_start_variables
from app.samvaad import MIC_TEST_USER, slot_at
from app.store import Store

ROOT = Path(__file__).resolve().parents[1]


async def show(msg) -> None:
    print(f"{'You' if msg.role == Role.USER else 'Agent'}: {msg.content}", flush=True)


async def main() -> None:
    load_dotenv(ROOT / ".env")
    env = {k: (os.environ.get(k) or "").strip() for k in (
        "SARVAM_AGENTS_KEY", "SARVAM_ORG_ID", "SARVAM_WORKSPACE_ID", "SARVAM_AGENT_ID")}
    missing = [k for k, v in env.items() if not v]
    if missing:
        sys.exit(f"Add these to .env first: {', '.join(missing)}")
    version = (os.environ.get("SARVAM_AGENT_VERSION") or "").strip()
    state = Store(Path(os.environ.get("STORE_PATH") or ROOT / "data" / "store.json")).load()

    agent = AsyncSamvaadAgent(
        api_key=SecretStr(env["SARVAM_AGENTS_KEY"]),
        config=InteractionConfig(
            org_id=env["SARVAM_ORG_ID"], workspace_id=env["SARVAM_WORKSPACE_ID"], app_id=env["SARVAM_AGENT_ID"],
            version=int(version) if version else None,  # None: the latest committed version
            user_identifier_type=UserIdentifierType.CUSTOM, user_identifier=MIC_TEST_USER,
            interaction_type=InteractionType.CALL, sample_rate=16000, initial_language_name=call_language(state)[1],
            # The same values a real call gets. The agent fills in the rest itself.
            agent_variables=on_start_variables(state, slot_at(datetime.now(timezone.utc))),
        ),
        audio_interface=AsyncDefaultAudioInterface(input_sample_rate=16000),
        transcript_callback=show,
    )
    try:
        await agent.start()
        await agent.wait_for_connect(timeout=10)
        print("Connected. Speak normally. Press Ctrl+C to hang up.", flush=True)
        await agent.wait_for_disconnect()
    finally:
        await agent.stop()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nCall ended.")
    except Exception as e:  # noqa: BLE001 - one readable line instead of a traceback
        sys.exit(f"Could not talk to the agent: {e}\n401 means Samvaad refused SARVAM_AGENTS_KEY. "
                 "Otherwise, check that the agent has a committed version.")
