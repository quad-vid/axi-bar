# Super Productivity fixtures

Hand-written responses of the Super Productivity Local REST API, shaped like the app's own task
model (`src/app/features/tasks/task.model.ts` upstream). Titles and IDs are invented.

| File               | Request                                     |
| ------------------ | ------------------------------------------- |
| `today-tasks.json` | `GET /tasks?tagId=TODAY` (envelope included) |
| `status.json`      | `GET /status`                               |

Times are Unix milliseconds for Saturday 21 Nov 2026 in UTC.
