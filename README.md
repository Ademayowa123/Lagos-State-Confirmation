# Lagos State Confirmation Exam Practice 2027

Plain HTML/CSS/JS + Supabase (same approach as AttendNG), hosted on Vercel.

## Setup
1. Create a **new** Supabase project. Run `supabase/schema.sql` in the SQL Editor.
2. Deploy the function: `supabase functions deploy manage-candidate`
   and set the secret `USERNAME_AUTH_DOMAIN` = `login.confirmation.internal`.
3. Create your admin login: Supabase > Authentication > Add user
   - Email: `admin@login.confirmation.internal`, choose a password, tick "Auto confirm user".
   - Then in the SQL Editor (use the user's id from the Authentication list):
     `insert into profiles (user_id, username, full_name, role) values ('<USER-ID>', 'admin', 'ADMINISTRATOR', 'admin');`
4. Open `assets/js/app.js` and put in your Supabase project URL and publishable key.
5. Deploy the folder to Vercel. Log in at `/login` with username `admin`.

## Using it
- Admin > Candidates: paste names, one per line, to create accounts. Share the username and password shown.
- Admin > Questions: add questions per section (4 options, one correct answer).
- Admin > Settings: questions per section and time allowed.
- Each new attempt draws random questions from each section.
