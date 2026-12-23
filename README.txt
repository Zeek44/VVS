STORE FRONT END

Open: double-click index.html. Fonts need an internet connection.
Admin: click "Store admin" at the bottom (or add #admin to the address).

Included: shop, product pages, cart, checkout with PDF invoice, admin (products,
categories, store and payment details, background music), themes, photo display,
invoice.py.

Not included: server, database, login, real payments or order emails.
Do not use it to take real orders. Products and photos are saved only in the
browser where you add them. Items added in the online preview are NOT in this
zip, and will not carry over to this copy.

INVOICES AND EMAIL
To show your bank details to every visitor, type them into the "let pay=" line
in index.html. Orders are not emailed automatically: the customer presses
"Email your order to us" (shown once you set an order email). Automatic email
needs a backend. invoice.py is for that backend (needs invoice_template.pdf beside it);
index.html fills the same template itself.

PYTHON INVOICE
The Python dependencies are installed and the invoice script is working.
Run either:
  .\python.cmd invoice.py
  npm run invoice

SUPABASE BACKEND WORKFLOW
1. Put the real Supabase PostgreSQL connection string in .env as DATABASE_URL.
   Use the pooled or direct connection string from the Supabase project, not a placeholder.
2. Run: npm install
3. Run: npm run migrate
   This creates the store tables and a public-read vvs-products image bucket.
4. Start: npm start
5. Open: http://127.0.0.1:8091

ADMIN WORKFLOW
1. Create the administrator in Supabase Authentication.
2. Get the user's UUID from Supabase Authentication.
3. Insert that account into the app_admins table:
   insert into public.app_admins (user_id, email)
   values ('<auth-user-uuid>', 'admin@example.com');
4. Open #admin, sign in with the Supabase email and password, then manage the catalog.
5. Upload an MP3, M4A, OGG, or WAV file in the Background music section. The shop
   attempts autoplay; browsers may block sound until a visitor presses Play.
   Leaving the admin route automatically signs out that browser tab.

ORDERS
Customer checkout creates a row in public.orders. The admin API and storage operations
require a signed-in user listed in public.app_admins. Keep SUPABASE_SECRET_KEY server-side
and never place it in index.html.
