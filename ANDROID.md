# Android companion (Termux): step by step

**What it is.** A tiny program (`android/jarvis_node.py`) in Termux on your phone. It connects *out* to your JARVIS every ~8 seconds and asks "any approved commands?". It runs a fixed list, reports the result, and nothing else. The cloud can never reach into your phone by itself.

**Fixed command list:** speak · notify · open URL · open app · battery · read notifications* · list/read/write files in ONE folder* · shell (off by default)*. (*asks you on the phone screen every time.) **It never turns on the microphone, camera or location** (there is no such command; the test suite checks this).

## Install (about 15 minutes)
1. Install **F-Droid** (f-droid.org). From F-Droid install **Termux** and **Termux:API**. (Do not use the Play Store version of Termux: it is outdated.)
2. Open Termux, then: `pkg update` → `pkg install git python termux-api` → `termux-setup-storage` (allow).
3. Android Settings → Apps → Termux:API → allow what you want to use. For *reading notifications*, enable **Notification access** for Termux:API.
4. In JARVIS open the **Android** tab → name your phone → **Add my phone**. Copy the **token** (shown once).
5. Get the files onto the phone: easiest is to open the `android` folder in your GitHub repo and copy `jarvis_node.py` + `install.sh` (for example `git clone https://github.com/<you>/<repo>` in Termux, then `cd <repo>/android`).
6. Run `bash install.sh`. Enter your JARVIS address and the token.
7. Start it: `termux-wake-lock; python ~/.jarvis/jarvis_node.py`. The Android tab should show **online** within ~10 seconds. Press **Test: make my phone speak**, then **Approve & run**.

## Keep it running
Install **Termux:Boot** (F-Droid), then create `~/.termux/boot/jarvis.sh` containing `termux-wake-lock` and `python ~/.jarvis/jarvis_node.py`. In Android settings set Termux battery usage to *Unrestricted* (otherwise Android may stop it).

## Config (`~/.jarvis/config.json`)
`server`, `token`, `folder` (default `~/storage/shared/JARVIS`: the only place files can be read/written), `allow_shell` (default `false`; even when true every shell command asks on the phone first).

## Safety
Two approvals protect private actions: you approve the exact request in JARVIS, **and** the phone shows its own yes/no dialog. Revoke any time by removing the phone in the Android tab (its token stops working at once).

## Limits (honest)
- **Accessibility Service automation (tapping inside other apps) is NOT included.** It needs a native Android app (Kotlin + APK build) which I could not build or test. Intents/Termux cover opening apps and links only.
- "Open app" uses Android's launcher via `monkey`; some phones restrict this.
- Tested with fake Termux commands (18 end-to-end checks), **not on a real phone**.
