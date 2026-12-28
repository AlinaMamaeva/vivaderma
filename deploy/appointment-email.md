# Pending approval. Apply only this override on vivaderma-staff-check
# together with the appointment-email revision. No migration or new worker.
# Shared UTC daily attempt budget including registration, recovery and retries.
RESEND_DAILY_LIMIT=80
# Preserve existing Resend approval, appointment approval and disabled SMS.
# Rollback: restore the limit to 5 and revert to c814244. The previous worker
# cannot distinguish new reminders from generic patient notices. Before reverting,
# fence delivery and resolve pending digest-bearing APPOINTMENT_NOTICE jobs.
