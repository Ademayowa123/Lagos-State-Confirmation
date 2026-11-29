# Lagos State Confirmation Exam Practice 2027

A practice website for candidates of the 2027 Lagos State confirmation examination.
Plain HTML / SCSS / JavaScript, with Supabase for logins and the database. Hosted on Vercel.

## What is in the project

```
index.html              Landing page
login.html              Log in
candidate.html          Candidate pages: home, exam, result
admin.html              Admin pages: candidates, questions, results, settings
vercel.json

assets/
  images/lagos-logo.png Logo, also used as the browser tab icon
  scss/style.scss       All styling (compile it to assets/scss/style.css)
  js/theme.js           Light / dark mode and its toggle button (loaded first on every page)
  js/app.js             Shared: Supabase keys, helpers, modals, change password, log out
  js/candidate.js       Candidate screens
  js/admin.js           Admin screens

supabase/
  schema.sql            Database tables, security rules and exam functions
  functions/manage-candidate/index.ts
                        Creates candidate logins and sets their passwords
```

## Setup

1. Create a **new** Supabase project and run `supabase/schema.sql` in the SQL Editor (once).
2. Turn off public sign-ups: Authentication > Sign In / Providers > "Allow new users to sign up".
3. Deploy the function from `supabase/functions/manage-candidate/index.ts`
   (Edge Functions > Deploy a new function) and turn **Verify JWT** off.
   The website calls it by the address Supabase gives it. If that is not
   `smooth-service`, change the name in `callManage()` in `assets/js/admin.js`.
4. Create your admin login: Authentication > Users > Add user
   - Email: `admin@login.confirmation.internal`, choose a password, tick "Auto Confirm User".
   - Then in the SQL Editor, using that user's ID:
     ```sql
     insert into profiles (user_id, username, full_name, role)
     values ('PASTE-USER-ID', 'admin', 'ADMINISTRATOR', 'admin');
     ```
5. Put your Supabase project URL and **publishable** key at the top of `assets/js/app.js`.
   Never use the secret key there.
6. Put `lagos-logo.png` in `assets/images/` and compile `assets/scss/style.scss` to `assets/scss/style.css`.
7. Deploy the folder to Vercel and log in with username `admin`.

## Using it

- **Candidates tab:** paste names, one per line, to create accounts. Copy the usernames
  and passwords shown (they appear once). Use **Reset password** to set a new password for a candidate.
- **Questions tab:** add questions one at a time, or import an Excel / CSV file
  (columns: section, question, option_a, option_b, option_c, option_d, correct, explanation).
- **Results tab:** every submitted attempt with section scores.
- **Settings tab:** questions per section, time allowed, and your own password.
- Each new exam draws random questions from each section. Candidates can do the four
  sections in any order, then submit. Correct answers stay hidden until submission.