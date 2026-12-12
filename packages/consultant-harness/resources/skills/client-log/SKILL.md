---
name: client-log
description: Turn unstructured meeting or call notes into a structured /client log command. Use when the user pastes notes, a transcript, or action items and wants them saved on the active client without rewriting the profile.
---

# Client log

Save meeting and call notes on a client record in `clients/<slug>.md`.

## Do this

1. Read the active client from the conversation, or ask for a slug. The file is `clients/<slug>.md`.
2. Leave the profile, stakeholders, existing meetings, unknown frontmatter keys, and the Markdown body as they are.
3. From the notes, extract only what was said.
   - `occurredAt` is an ISO date or date-time. If the notes omit it, ask. Do not invent a day.
   - `title` is a short name for the meeting or call.
   - `kind` is `meeting` or `call` when the notes say which.
   - attendees are the people who were there.
   - notes are the substance, not a second copy of the action list.
   - action items have text, owner, due date, and status (`open`, `done`, or `cancelled`). Default status is `open`.
4. Show one command and wait for the user to run it.

```
/client log <slug> --at <datetime> --title "<title>" --kind <meeting|call> --attendee "<name>" --notes "<notes>" --action "<text>|<owner>|<due>|<status>"
```

Repeat `--attendee` and `--action` once per item. Omit a flag you cannot fill. Rephrase action text that contains `|`, because `|` separates the action fields.

5. After the user runs the command, read the file again and confirm the new meeting is last and the body prose is unchanged.

## Do not

- Do not call `/client new` to update an existing client.
- Do not drop an action item that has an owner or a date.
- Do not score MEDDPICC from a meeting log unless the user asked to qualify an opportunity. That is `/opp qualify` and the `meddpicc-qualify` skill.
