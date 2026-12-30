# Existing LocalStorage mapping

## Current storage inventory

The source scan found one direct application key: `fittrack.workouts.v1`, exported as `STORAGE_KEY` by `src/data/workoutPlan.js`. `readWorkoutState()` normalizes older or partial versions into version 4; `writeWorkoutState()` serializes the whole state under that same key. `src/hooks/useFitState.js`, Dashboard, Progress, and Workouts all use these helpers. Goals, Nutrition, and College use `useFitState`. Auth persistence belongs to Supabase Auth and is separate; it is not an application fitness-data source. No application `sessionStorage` calls or other direct LocalStorage keys were found.

Do not rename, clear, or overwrite `fittrack.workouts.v1` as part of Stage 6A. Do not run a browser import or write script as part of applying the schema.

## Mapping reference

| Local state path | Database destination | Mapping notes |
| --- | --- | --- |
| `trackingStartDate` | `workspaces.tracking_started_on` | Keep as a local calendar `date`; no UTC conversion |
| `plans[Monday…Sunday]` | `workout_plans` | One row per weekday; `id` maps to `client_plan_key`, title/rest text/scheduled/exercises map directly; exercise array stays JSONB and keeps order |
| `scheduleBaseline[day]` | `workout_plans.schedule_baseline` | Initial scheduled setting used before dated changes |
| `scheduleHistory[day][]` | `workout_schedule_events` | One row per event with weekday, effective date, and scheduled flag |
| `records[YYYY-MM-DD]` | `workout_sessions` | Date key maps to `session_date`; store day, `scheduledSnapshot`, `completed`, `completedAt`, and `planSnapshot`; keep partial sessions |
| `completedExerciseIds` plus `completedExerciseSnapshots` | `exercise_completions` | One row per checked id with its exercise snapshot fields; do not infer completion from a completed session |
| `college.rescheduledWorkouts[sourceDate]` | `workout_reschedules` | Preserve source, destination, original plan weekday, session minutes, and created time; do not rewrite `records` |
| `goals[]` | `fitness_goals` | Local `id` maps to `client_goal_key`; blank target/progress strings become SQL `NULL`; equal priority maps to the same `priority_rank` |
| `goals[].progressNotes[]` | `goal_progress_notes` | Keep note id as client key and note text; preserve original locale date in `original_date_label`, and parse to `recorded_on` only when unambiguous |
| `nutrition.targets` | `nutrition_targets` | One row per workspace; map calorie/protein bounds, water litres, and sleep bounds |
| `nutrition.foodLogsByDate[date][]` | `food_logs` | Date key becomes `logged_on`; map id, meal, name, serving, calories, protein |
| `wellness.waterByDate[date][]` | `water_logs` | Date key becomes `logged_on`; map id, ml to `amount_ml`, and local `at` label to `logged_at_local` when parseable |
| `wellness.sleepByDate[date]` and `recoveryByDate[date]` | `sleep_logs` | Merge the two objects for the same date into duration, quality, sleep notes, recovery notes, and checklist JSON |
| `weights[]` | `weight_entries` | Map id, date, kg value, and createdAt; preserve multiple entries on a date |
| `college.enabled`, `collegeDays`, timetable, breaks, suggestions, meal prep, reminders, session minutes | `college_timetables` | One settings row per workspace; preserve flexible checklist/suggestion JSON where it matches the current shape |
| `college.dailyTemplate[]` | `daily_activities` | Template rows use `schedule_date = NULL`; retain ids and sort order |
| `college.dailySchedulesByDate[date][]` | `daily_activities` | Date-scoped rows; record each key in `daily_schedule_overrides`, including intentionally empty arrays |
| `college.activityDoneByDate[date][activityId]` | `daily_activity_completions` | Map each true/false check to the date and template/date activity key; preserve unknown old activity keys with nullable `activity_id` |
| `college.mealPrepByDate[date]` | `college_timetables.meal_prep_by_date` | Preserve as date-keyed JSON until a later normalization decision |

The LocalStorage object does not contain a `workspace_id` or reliable creator IDs. A future import must explicitly select the destination workspace and importing authenticated owner. It must never guess a workspace from email or from a client-provided owner ID.

There is no LocalStorage invitation state to import. `workspace_invitations` are new server-side collaboration records created after a workspace exists; never derive, seed, or reuse invitation tokens from browser data.

## Identity and date considerations

Existing custom ids are strings (often `crypto.randomUUID()` with a fallback), while database ids are UUIDs. Keep original strings in each `client_*_key` column so retries can be matched even when a local id is not a valid UUID. `YYYY-MM-DD` record keys are local dates; parse and insert them as SQL `date` values. Do not round-trip them through UTC timestamps. Goal-note date labels and water `at` labels are locale strings; keep the original label when parsing cannot be proven correct.

## Multiple browser snapshots

The application currently models one shared workout record per workspace date, one shared goal set, and one shared daily nutrition/wellness state. If both accounts have independently accumulated LocalStorage data, do not blindly combine same-date sessions, goals, or date-scoped settings. Pick an explicitly approved canonical snapshot and reconcile conflicts before import. The schema's uniqueness constraints deliberately make these conflicts visible rather than silently duplicating a date.
