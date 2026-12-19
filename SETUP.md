# Setting up your family photo site

About 20 minutes, all in a web browser. No programming needed.

## What you need

- **A GitHub account** (free) at [github.com/signup](https://github.com/signup). Your copy of the site's code is kept there, and updates arrive through it. You won't need to look at it again after setup.
- **A Cloudflare account** (free) at [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up). This runs the site and stores the photos. Add a payment card under **Billing** so you can buy a domain.
- **Two passwords you've picked:** a *family password* everyone uses to see the photos, and an *admin password* only you use.

## 1. Create your site (5 minutes)

1. Press the **Deploy to Cloudflare** button: [deploy.workers.cloudflare.com/?url=https://github.com/Naearls/family-photo-site](https://deploy.workers.cloudflare.com/?url=https://github.com/Naearls/family-photo-site)
2. Sign in to Cloudflare if it asks, and connect your GitHub account when it asks (this is where your copy of the code goes).
3. Give the project a name, such as `smith-photos`. Leave the database and storage names as they are.
4. Under **Secrets**, type your two passwords into **FAMILY_PASSWORD** and **ADMIN_PASSWORD**.
5. Press **Create and deploy**. After a couple of minutes Cloudflare shows a link ending in `.workers.dev`. Open it.

## 2. Finish on the Getting started page (15 minutes)

1. On your new site, sign in with your **admin password** and go to **Admin › Getting started** (or add `/setup` to the address).
2. Work down the list. It explains each step with links straight to the right Cloudflare page, and ticks each one off by itself once it's done:
   - **Name your site** and type your own name.
   - **Use your own web address:** buy a domain in Cloudflare (most .com names are about $10 a year) and connect it to the site.
   - **Turn on the photo email address**, such as `photos@smithfamilyphotos.com`, and send yourself a test photo.
   - **Choose who can email photos in**: add each family member's email address.
   - **Add your family** with 3–5 face photos each, so the site can say who's in each photo.
   - **Add your first photos.**
3. Share the web address and the family password with the family, and tell them the photo email address. That's all they need.

Extras you can turn on later from the same page: a Sunday email of the week's new photos, a backup copy in Dropbox, and a daily email when someone suggests a fix to a photo.

## Updates

Your site never changes on its own. When a new version is out, **Admin › Updates** says so and lists what's new. If you'd like it, press **Open the update page**, then **Run workflow**, leave the version box empty, and press the green **Run workflow** button. Cloudflare installs it in about 3 minutes. Your photos, names, passwords and settings are never touched; they're kept in Cloudflare, not in the code.

**Going back:** if you don't like a new version, the same section shows the version before. Run the workflow again with that version typed in the box. If the site isn't working at all, Cloudflare can switch back instantly: Admin › Updates links to your site's **Deployments** page, where **Rollback** on the one before takes a few seconds.

## If something goes wrong

- **To change the family or admin password:** in Cloudflare open **Workers & Pages**, click your site, then **Settings › Variables and Secrets**, and set `FAMILY_PASSWORD` or `ADMIN_PASSWORD`. Everyone using the old password is signed out and needs the new one. They can't be changed or removed from the site itself, so nobody can lock you out.
- **To give someone their own login:** sign in as an admin and open **Admin › Passwords › More logins**. Each login has its own password and is either Family or Admin, and any admin can add, change or remove them.
- **Forgot the admin password?** In Cloudflare open **Workers & Pages**, click your site, then **Settings › Variables and Secrets**, and set `ADMIN_PASSWORD` to a new one. That one works straight away, in place of the one you lost.
- **"The site's passwords aren't set up yet" on the sign-in page:** the same Cloudflare page; add `FAMILY_PASSWORD` and `ADMIN_PASSWORD` as secrets.
- **A photo email bounced:** the sender isn't on the list yet. The Getting started page shows the last address that was turned away, with a button to let them in.
- **Costs:** see **Billing** in Cloudflare. A family adding a few hundred photos a month normally stays within the free storage for the first few years.
