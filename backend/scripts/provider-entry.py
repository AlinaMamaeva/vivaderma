"""Store one inactive provider profile. Never source this file into the preview."""
import argparse
import getpass
import os
from pathlib import Path
import re
import sys
import tempfile
import warnings

groups = {
    "stripe-readiness": {"STRIPE_READ_ONLY_KEY": "rk_live_"},
    "stripe-live": {"STRIPE_SECRET_KEY": "sk_live_", "STRIPE_WEBHOOK_SECRET": "whsec_"},
    "stripe": {"STRIPE_SECRET_KEY": "sk_test_", "STRIPE_WEBHOOK_SECRET": "whsec_"},
    "voice": {"OPENAI_API_KEY": "sk-", "OPENAI_PROJECT_ID": "proj_"},
    "claude": {"ANTHROPIC_API_KEY": ("sk-ant-api", "sk-ant-usr-", "sk-ant-svc-")},
    "resend": {"ACCOUNT_RESEND_API_KEY": "re_"},
    "twilio": {"SMS_TWILIO_ACCOUNT_SID": "AC", "SMS_TWILIO_AUTH_TOKEN": "",
               "SMS_TWILIO_MESSAGING_SERVICE_SID": "MG", "SMS_TWILIO_VERIFY_SERVICE_SID": "VA"},
}


def capture(group, home, prompt):
    entries = []
    for field, prefix in groups[group].items():
        value = prompt(field + " (hidden) ")
        if (not value.startswith(prefix) or not re.fullmatch(r"[A-Za-z0-9_.-]{10,512}", value)
                or (group in ("stripe-live", "stripe-readiness") and not re.fullmatch(prefix + r"[A-Za-z0-9_]+", value))
                or (group == "claude" and value in prefix)):
            raise ValueError("Invalid format")
        entries.append(field + "=" + value + "\n")
    directory = Path(tempfile.mkdtemp(prefix=".vd-onboarding-", dir=home))
    target = directory / (group + ".env")
    with os.fdopen(os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as output:
        output.writelines(entries)
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("group", choices=groups)
    args = parser.parse_args()
    warnings.simplefilter("error", getpass.GetPassWarning)
    if not sys.stdin.isatty():
        sys.exit("Use a private interactive terminal.")
    try:
        target = capture(args.group, Path.home(), getpass.getpass)
    except (ValueError, EOFError, KeyboardInterrupt, OSError, getpass.GetPassWarning):
        sys.exit("Capture failed. Check the credential type and private terminal.")
    print("Inactive profile saved at", target)
