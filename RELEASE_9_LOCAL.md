# Release 9 local rehearsal

Manual acceptance passed for Releases 8 and 9. This approval covers the isolated mock workflows only. Use only synthetic information and fictional audio. The combined test preview retains the Release 7 database and requires RELEASE_7_LOCAL, RELEASE_8_LOCAL and RELEASE_9_LOCAL set to true. Set WRITING_PROVIDER and VOICE_PROVIDER to mock, enable WRITING_CLINICAL_ENABLED and WRITING_NONCLINICAL_ENABLED, and leave all external approvals disabled. FFmpeg and FFprobe are required. The local operator launcher owns credentials outside Git. Never rerun the original database seeder.

## Review

Use a synthetic OWNER. Existing staff permissions still apply. In Patient Messages, try the grammar example “We is checking teh draft.” For translation use “Hello, your appointment is confirmed.” or “Здравствуйте, запись подтверждена.” Unsupported translations return an error. RELEASE_9_MOCK_FORMAT selects openai or claude response fixtures. They exercise deterministic edits only. No Claude SDK or external model is connected.

Record only fictional audio. The mock returns a fixed transcript. Edit and explicitly insert the transcript, then review the message before sending. Closing or discarding releases recording resources.

In Add Visit, Add Care Plan or an empty staff message, open Scribe. Enter one labelled line per destination. For a visit try:

    Reason: Fictional review
    Private note: Staff example only
    Recommendations: Example for patient review

For a plan try:

    Instructions: Fictional plan
    Morning: Sample wash | 2 ml | daily | Example instructions
    Evening: Demo cream | 1 ml | daily | Example instructions

For an empty message try:

    Message: Hello, your appointment is confirmed.

The parser copies supplied text locally, adds only explicitly labelled daily steps and never infers treatment, quantities or dates. Other schedules must be set in the editor. Only the destination identifiers go to the scribe authorization endpoint. Check every field before applying. Save, publish and send remain separate. Private notes stay out of writing requests. Clinical writing assistance and scribe retain OWNER authorization. Voice requires care access and an eligible conversation.

## Verification and limits

Run npm run backend:build and node backend/test/run-functional.mjs release9 writing voice. Verify Chrome at 1440, 820 and 390 px with a fake microphone. Check review cancellation, no automatic persistence and patient isolation. Live model quality, legal review, clinical safety, consent, retention, provider agreements and production credentials remain outstanding. The mock checks do not establish safety for live generative output.
