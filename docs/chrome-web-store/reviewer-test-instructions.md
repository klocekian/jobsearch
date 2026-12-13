# Test instructions tab

The extension does nothing useful while signed out, and users sign in with Google. A reviewer
who can't sign in will reject the extension for "functionality could not be verified", so
reviewers get a password sign-in instead.

## The review account

Reviewers sign in with a password at https://job.fieldlines.io/login/review, which opens a
shared account (`reviewer@job.fieldlines.io`, "Jordan Avery") with made-up Application Fields.
It is on only while `REVIEW_LOGIN_PASSWORD` (16 characters or more) is set in the production
environment; without it the page and route answer 404. While it is on, the account may use the
server's AI keys, so "Re-extract with AI" works without a key of its own.

To turn it off after approval, remove `REVIEW_LOGIN_PASSWORD` from the Vercel project and redeploy.

## Text for the "Test instructions" field

Put `reviewer` in the dashboard's username field and the review password in the password
field. Paste this into the additional-instructions box:

```
This extension saves job postings to the user's Job Search account at https://job.fieldlines.io, and fills job application forms from that account. A test account is provided.

1. In a new tab, go to https://job.fieldlines.io/login/review and enter the password above. This signs you in to a test account with made-up details. The extension uses this sign-in session, so sign in first.

CLIP
2. Open any public job posting. Examples:
   https://job-boards.greenhouse.io/  (open any company's posting)
   https://jobs.lever.co/  (open any company's posting)
3. Click the extension's toolbar icon. The side panel opens.
4. Click "Clip this page". Company, title, location, salary and the job description are filled in.
5. Optional: click "Re-extract with AI" to have the server fill any missing fields.
6. Click "Save Job". Click "View job" to see it saved in the tracker.
7. Reload the posting and reopen the panel. It shows "Already saved".

FILL
8. Open an application form, e.g. the "Apply" form of the same Greenhouse or Lever posting.
9. In the side panel, switch to the "Fill" tab and click "Fill application fields". Name, email, phone and link fields are filled from the test account's profile and outlined in green. Nothing is submitted.
10. Click any value in the list to copy it.

The extension reads or changes a page only when one of these buttons is clicked. The "Server" link at the bottom of the panel is a developer setting. Leave it on job.fieldlines.io.
```

> Swap the two example links for direct links to one posting each, checked the week you submit.
> Board-level URLs can change.
