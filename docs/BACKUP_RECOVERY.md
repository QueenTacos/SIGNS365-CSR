# Backup failure detection and recovery

| Situation | How it is detected | Recovery | Can it overwrite an earlier good backup? |
|---|---|---|---|
| Function error (snapshot, build, upload, verify) | Run row = FAILED with the error; red alert in the app | Automatic retry at 4:45 PM (Excel) / 4:50 PM (DB snapshot)*; or “Run a backup now” | No — scheduled files are uploaded with overwrite off |
| Upload interrupted / partial | Storage uploads are all-or-nothing; the run then fails verification (download + SHA-256) | Retry writes a new name with `_attemptN`* | No |
| File stored but restore check fails | Run = FAILED “restore verification failed”, mismatches listed | Retry creates `_attemptN`*; the bad file stays for investigation | No |
| Scheduler never fired (cron/pg_net/network) | 5:15 PM check records “MISSED” FAILED row*; app also alerts after 5 PM if no success | Run a manual backup | No |
| Holiday / backups switched off | Recorded as skipped; no alert | — | — |
| Older versions | Dated names, no delete policy, never overwritten | Download any date from Import / Export | — |

\* Pending your approval: migration `…1400_cron_backup_monitoring` + functions `db-snapshot` and the `_attemptN` change to `daily-backup`.
Until then: one scheduled attempt per day, the app's after-5-PM alert, and manual backups.
