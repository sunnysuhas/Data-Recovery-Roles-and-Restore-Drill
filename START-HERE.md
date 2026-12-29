# Start here: Task 6, Data Recovery, Roles and Restore Drill

This is all you need for your certificate. `README.md` describes the full version. It is optional, for those who want to do more.

## Steps

1. **Choose your app.** Use your booking app from an earlier project, or make a very small one with a list of bookings.
2. **Add a login.** Save passwords only as a hash (bcrypt or argon2). Add login and logout.
3. **Read the roles.** Open roles.csv. It says what each role may do. Use three roles: customer, desk and owner.
4. **One function for rights.** Write one function that answers: may this role do this action? Use it in each address of your server. A wrong role gets error 403.
5. **Hide instead of delete.** Replace "delete" with "archive". The row stays in the database and can come back.
6. **Keep a diary.** Save who did what and when. The owner can read this list.
7. **Lose and restore.** Write a script that copies the database. Then delete all bookings on purpose, bring them back from the copy, and write down how many minutes you needed.
8. **Test and explain.** Write six tests that send requests with wrong roles. The README has the steps to restore, so that another person could do it.

## What you submit

- One public GitHub link with the code, the backup script, the six tests and a README

Write this title at the top of your work: **Task 6: Data Recovery, Roles and Restore Drill**

Paste one link that opens without signing in into Task 6 on your Torodo dashboard. More links go into the note for your reviewer.

## What your reviewer looks for

- No password is saved as plain text.
- A wrong role gets error 403 from the server, not only a hidden button.
- The lost bookings came back, and the time is written down.
- Six tests pass.
