# Family Photos

A private family photo timeline. Family members upload photos on the site, or email them to one address if that's easier for them. The site reads the date and place each photo was taken, picks up tags from the email, and shows everything on a timeline behind a shared password. Everyday things (reviewing, tagging, captions, dates, deleting) are open to everyone signed in, and face matching that runs in your own browser suggests who is in each photo. The admin page opens the more advanced features and upkeep: teaching face recognition, who can email photos in, passwords, the Trash, backups and updates.

Everything runs in your own Cloudflare account. For a family archive the cost is roughly the domain (about $10–12 a year) plus storage (free up to 10 GB, then about $0.015 per GB each month).

## How family members use it

- **Upload photos on the site (easiest):** sign in, press **Upload**, pick photos and videos from your phone or computer, and add a caption, tags or people if you like. Any number at once, and it keeps going if the connection drops.
- **Or from a link or a phone:** paste an iCloud Shared Album, Google Photos shared album, Google Drive, Dropbox or OneDrive folder, or WeTransfer link (or a Mail Drop link to one file) in the Upload page's **Or add from a link** box, and the site brings the photos in by itself. **📱 Phone app** on the Timeline puts the site on a phone's home screen; on Android it then shows in the Share menu, and on iPhone a Shortcut does the same.
- **Or email them in, if that's easier for you:** send them as attachments to the photo address, such as `photos@yourdomain.com`. Only addresses on the admin page's list are accepted. Whatever is in the subject line becomes the caption; put hashtags anywhere in the subject or message (`#beach #birthday`), or a line like `Tags: beach, grandma's house`, and `@Emma` tags a person.
- **View:** open the site, enter the family password once (it is remembered for a year), and scroll. Photos from one email show as one card ("Grandma sent 8 photos: Beach day"); tap it to see them all.
- **Search:** one box for names, tags, dates ("June to August", "Owen age 3"), places ("Michigan", from the photo's GPS) and what's in the picture ("playground", "dog"). Similar words count too unless **Exact match only** is ticked. The **Show** filter keeps to photos, videos or PDFs.
- **Favorites and albums:** tap ☆ on any photo to add it to the family's Favorites album, or **Add to album** to put it in an album you make yourself, next to the ones made automatically for trips, holidays and birthdays.
- **Hearts and comments:** open any photo and tap ♥ or Comment. The site asks for your name once per device. Nobody gets emailed about comments; the 💬 button at the top (in the ☰ menu on phones) shows the newest ones, with a badge counting what's new since you last looked.
- **Suggest a fix:** in any photo, change the caption, date, tags or people. The admin approves or declines it with one tap on `/fixes` (linked from the admin page).
- **Quiet videos** are turned up while they play (`public/video-sound.js`), on the photo screen, in Review and on shared links. The **Louder** button switches it off and on for that device. The stored video and downloads stay as recorded.
- **Finding your way:** every page has the same header (`public/nav.js`, put in by `src/site-nav.js`). Five sections, each with its own small tabs: **Photos** (Timeline, Calendar, Map, On this day), **Albums** (All albums, Favorites), **Growing up** (By age, Side by side), **Quotes & stories**, and **Watch & make** (Slideshow, Recaps, Photo book). Upload, Review (with how many photos are waiting) and Comments are always at the top; Shared links, Sunday email, Phone app, Admin and Log out are in the ☰ menu. On phones the five sections are a bar along the bottom. On the timeline, **Filters** holds Show (photos, videos, PDFs), Exact match only and Manual tags only. On a photo, ♥, Favorite, Comment and Tell its story are always there; the rest is under **⋯ More**.
- **Other views:**
  - **Calendar:** a month at a time; each day shows a photo and how many were taken. Tap a day to see them.
  - **Map:** every photo with a location, as photo pins that bunch together when zoomed out. Tap a bunch or a named place to list its photos, and a photo to open it. Map pictures come from OpenStreetMap (no account or key). The search box filters the map too.
  - **Growing up** (its own section): one photo of a person for each year of age (needs their birthday on the admin page), each year, or each month. The site picks a photo where they're on their own; tap any spot to choose a different one.

## How it works

| Piece | What it does |
| --- | --- |
| `src/index.js` | The Worker. Receives email, serves the site, checks the password, and provides the small API. |
| `src/ingest.js` | Reads an email: finds photo attachments, reads EXIF date and GPS, parses tags and caption. |
| `src/auth.js` | Family and admin passwords, signed login cookies. |
| `public/` | The timeline (`index.html`, `app.js`, with its Growing up view in `growing-up.js`), calendar and map pages, the shared photo viewer (`viewer.js`), login page, admin page (`admin.html`, `admin.js`) and the photo review page (`review.html`, `review.js`, with face matching helpers in `faces.js`). Leaflet (map) and face-api are copied into `public/vendor` at build time, so no outside script CDNs are used. |
| `migrations/` | Database tables. |

**Privacy:** every page, photo and bit of family data requires the password. The site's own code files (scripts, style sheet, icon, and the libraries in `public/vendor`) are the exception: Cloudflare serves those directly without running the Worker, which saves about 25 Worker requests per page view. They hold code only, the same as the public copy, and `test/static-assets.test.js` checks that none of them holds a name, address or password; each one is listed in `run_worker_first` in `wrangler.jsonc`. Every response carries `X-Robots-Tag: noindex, nofollow, noarchive, noimageindex`, and `robots.txt` disallows everything. Faces are matched in the admin's browser, so no photos or faces go to an outside service.

**iPhone (HEIC) photos:** only Safari can show HEIC files, so the site makes a JPEG copy of each one and shows that everywhere. The copy is made in a browser: the Upload page does it right after uploading, the background helper (below) does it for emailed ones and any older ones, and anyone whose browser can't show a HEIC photo converts it on the spot the first time they see it. The HEIC file is kept untouched in storage as the original (its key is in `photos.original_key`). The converter is libheif via the `heic-to` package, copied into `public/vendor` at build time.

**Adding from a link:** the Upload page has an **Or add from a link** box. Paste an iCloud Shared Album link and the site fetches every photo and video in it itself (`src/link-import.js`, `src/icloud.js`, `public/link-import.js`), a few at a time, then opens Review for them like an upload. New-style links (`photos.icloud.com/shared/album/…`, iOS 27 and later) give full-size originals plus the album's own date, time zone and place, which are used when the file has none. Old-style links (`www.icloud.com/sharedalbum/#…`) need "Public Website" turned on and give Apple's reduced copies (2048 px photos, 720p videos) with most details stripped. Google Drive, Dropbox and Mail Drop links to a single file work too. Shared Dropbox folders (`www.dropbox.com/scl/fo/…`, older `/sh/…`) are listed and downloaded with Dropbox's official API (`src/link-services/dropbox.js`), signed in as the site's own Dropbox app (app key + secret saved on the admin page under "Dropbox folder links", with `files.metadata.read` and `sharing.read` ticked), which reads only the shared links it's given; folders inside the folder come too. Each item brought in is remembered in `link_imports`, so pasting the same album again later adds only what's new, and something deleted on purpose doesn't come back. These are the calls icloud.com itself makes, not a published Apple API, so if Apple changes them the box says the link couldn't be read. Google Drive folders (read from Drive's public "embedded folder view", no key needed), Google Photos shared albums (`photos.app.goo.gl/…`; the same `batchexecute` calls the album page makes, originals via `=d`/`=dv`), personal OneDrive links (a guest "Badger" pass and the documented `shares` API at my.microsoftpersonalcontent.com; work or school OneDrive: single files only) and WeTransfer (`/api/v4/transfers/…/prepare-download` and `/download`) live in `src/link-services/`, one module each. Like iCloud, none of these is a published API for shared links, so any of them can stop working if the service changes its page. Smash and Amazon Photos aren't supported: Smash only lets programs download with an API key from a Smash developer account, and Amazon Photos share links only answer a real signed-in-style browser session, not a server. iCloud album, Dropbox, Drive folder, Google Photos, OneDrive and WeTransfer links sent by email go into the same queue as pasted links, and the reply says they're on their way. Shared albums and folders can list only some of their photos while the rest are still uploading, so the site looks at iCloud, Google Photos, Google Drive, Dropbox and OneDrive album and folder links again as soon as everything found so far is in. If more turned up, it looks again 5 minutes after those are in, then every 10 minutes, until no more turn up, and late photos join the same group. A note ("Lake trip") can be typed next to the link when pasting it, or in its box in the list below while its photos come in or after; the note also shows in Review when opened from that link.

**Dates:** the photo's own "date taken" is used when it has one. If not (for example, a screenshot or a photo whose metadata a phone removed), the email's sent date is used and the viewer shows "(date it was sent)". You can correct dates on the admin page.

## One-time setup

The easy way is the **Deploy to Cloudflare** button and the site's own **Getting started** page (`/setup`): see [SETUP.md](SETUP.md). The button creates the database and photo storage and asks for the two passwords; Getting started walks through the domain, the photo email address, senders and family, and ticks each step off by itself.

**Site settings** (`src/settings.js`, table `site_settings`): the site's name and the admin's name are set on Getting started. The site learns its web address from the first visit on its own domain, and its photo email address from the first email that arrives (emails it sends come from that domain). The secret that signs login cookies is made automatically. Worker variables `SITE_NAME`, `SITE_URL`, `ADMIN_NAME` and the secret `SESSION_SECRET` still work and are used when nothing is saved (`SITE_URL`, when set, always wins).

### By hand, from a computer

You need a Cloudflare account (free), a domain on Cloudflare, and Node.js 20+.

1. **Buy or move a domain to Cloudflare.** Cloudflare Registrar sells domains at cost. The photo address and website will both use it.
2. **Install and log in:** `npm install`, then `npx wrangler login`.
3. **Set the passwords** (you'll be prompted for each value):
   ```sh
   npx wrangler secret put FAMILY_PASSWORD   # the one you share with family
   npx wrangler secret put ADMIN_PASSWORD    # only for you
   ```
4. **Deploy:** `npm run deploy` (`scripts/deploy.mjs`). On a new copy with no `database_id` in `wrangler.jsonc`, this creates the database and photo storage, then sets up the tables. Afterwards it updates the tables before each new version goes out.
5. **Finish on the Getting started page:** visit `/setup` and sign in with the admin password. It covers the custom domain (Workers & Pages → your Worker → Settings → Domains & Routes) and the photo address (your domain → Email → Email Routing → Routing rules → custom address, action **Send to a Worker**).
6. **Second copy in Dropbox (optional):** the site copies every new photo and video to a Dropbox "App folder" each hour, plus a daily copy of the database (names, tags, captions). Set it up on the admin page under "Dropbox backup": create an app at dropbox.com/developers/apps (Scoped access, App folder), tick `files.content.write` on its Permissions tab, add the Redirect URI shown on the admin page, paste the App key, and press Connect Dropbox. To accept shared Dropbox folder links, also tick `files.metadata.read` and `sharing.read` on that app (or a new one) and paste its App key and App secret under "Dropbox folder links". For the monthly "all good" email, add your address in Cloudflare under Email Routing > Destination addresses, confirm it, and save it on the admin page. Photos deleted on the site stay in Dropbox.

## Copies for other families

Other families run their own copy in their own Cloudflare account, and pay their own (small) bill. They start from a **public copy** of this repository, made by `scripts/make-template.mjs` and published by the **Publish public copy** workflow (`.github/workflows/publish-template.yml`) after every merge to main. The public copy:

- has no history, no personal notes, and none of this site's ids or addresses (the script stops if it finds any);
- has the Deploy to Cloudflare button in its README, and [SETUP.md](SETUP.md);
- includes a **Get updates** workflow (`template/.github/workflows/get-updates.yml`) that only runs when the family's admin presses Run workflow. It copies the newest version, or one they name (to go back), from the public copy with `scripts/get-updates.mjs`, keeping their own Worker, database and storage names. Cloudflare then deploys it.

**Families choose when to update.** Their **Admin › Updates** section (`src/updates.js`) checks the public copy's `release.json` every few hours, lists the notes for each newer version, links to their Get updates page, and explains going back (the workflow with the previous version, or Cloudflare's instant Rollback). **`release.json` decides what's published:** the public copy only changes when its first version is new, and each published version is tagged `v<version>`. So a change that families should get needs a new version at the top of `release.json` with plain-English notes; other merges wait for the next version. This site has no `source` in `release.json`, so it shows no Updates section.

To turn publishing on, once: create an empty **public** repository (say `family-photo-site`), then in this repository's **Settings › Secrets and variables › Actions** add a variable `TEMPLATE_REPO` (`your-github-name/family-photo-site`) and a secret `TEMPLATE_TOKEN`: a fine-grained personal access token for that one repository with **Contents** and **Workflows** set to read and write. Run the workflow once from the Actions tab.

Because families install new versions from the public copy, migrations must keep working on a database that's missing optional setup (no Dropbox, no email sending, no `ADMIN_EMAIL`). They must also leave older code working, since a family can go back a version after the database has moved on: add tables and columns, don't rename or drop them.

## Photos without a date

Some photos arrive without a "date taken" (screenshots, edited or forwarded pictures, some phone uploads). They are dated the day they were sent or uploaded for now, and:
- the Upload page asks for a date for each one (or one date for all), and the confirmation email mentions them;
- the admin **Review photos** page has a **Needs a date** tab. Pick photos and use **Set date**, or open one and type its date.

Dates can be a day (`6/15/2024`), a month (`June 2024`) or just a year (`2024`). Month and year dates show as "Sometime in June 2024". Videos use the recording date stored in the file when there is one.

**PDFs** (report cards, scanned drawings, certificates) can be emailed in or uploaded like photos. They show on the timeline with a picture of their first page, made by whichever browser first opens them, and tapping one opens the whole PDF in the browser's own viewer. The date is when the PDF was made if the file says so, otherwise the day it was sent. Tags, @names and captions work as they do for photos; faces aren't looked for in PDFs, and PDFs stay out of slideshows, recaps and the photo book.

## Daily summary of suggested fixes

Once a day (14:23 UTC) the site emails the admin a short list of new suggestions, and only if there are any. To turn it on:

1. In Cloudflare, open **Email Routing → Destination addresses**, add the admin's email, and click the link in the verification email.
2. Open **Workers & Pages → family-photos → Settings → Variables and Secrets**, add a plain-text variable `ADMIN_EMAIL` with that same address, and deploy.

Until both are done, suggestions still queue on `/fixes`; only the email is skipped.

## Sunday photo email

Anyone signed in can add an email address on the **Sunday photo email** page (linked under the timeline and from the admin page). Every Sunday at 14:23 UTC, each address gets a short email with up to 6 of the week's new photos inside it, a photo from this week in an earlier year, and a button to the site. Nothing is sent in a week with no new photos, and each email has a one-tap unsubscribe link.

The email can go to any address only once the domain is set up for sending: in the Cloudflare dashboard open **Compute › Email Service › Email Sending**, choose **Onboard Domain**, pick the site's domain and let it add the DNS records. Until then the page shows why sends didn't go through. The admin can press **Send this week's now** next to an address to try it.

## Family albums

Besides the albums the site makes by itself (trips, birthdays, holidays, popular tags), anyone signed in can make their own. On **Albums**, press **＋ New album**, give it a name, then tap the photos to put in it (there's a search box). You can also open any photo and press **＋ Album**, or pick photos on the Review page and press **＋ Add to album**. On an album's page, **＋ Add photos**, **Take photos out**, **Rename** and **Delete album** do what they say; deleting an album or taking a photo out never deletes the photo. Family albums play as a slideshow and get share links like any other album, and a share link keeps up as photos are added. The search box at the top of **Albums** narrows the page to the albums and tags with the typed words in their name (`public/album-search.js`), including tags on too few photos to have an album of their own.

## Share links

To show one photo, video or album to someone without the password, open it and press **🔗 Share link**, pick how long the link should work (a week or a month), and paste the link into a text or email. The link opens a plain page with just that photo (or the album's photos), its caption and date: no menus, names of who is in it, tags, comments, and nothing else on the site. Files go out exactly as stored, with all their details (including where a photo was taken).

To pick several photos at once, press **☐ Select** on the Timeline, a search, an album or Growing up (or tick the round box in a photo's corner on a computer, or press and hold a photo on a phone). Tap the photos you want, then use the bar at the bottom: **Share** (on a phone, send the photos themselves by text, WhatsApp or email, or make one link to them), **＋ Album**, or **＋ Share list**. Ticking a "sent together" card picks all of its photos.

Each phone or computer also has its own **share list**: press **＋ Share list** on a photo, on picked photos, or on Review's picked photos. A **Share list** button appears at the bottom of the page: open it, take off any you don't want, give it a name if you like, and make one link for the whole list. Then press **Start a new list** to build another one for someone else; each link keeps the photos it was made with.

Anyone signed in can make links, and **More > Shared links** lists every link with how often it was opened and a **Stop sharing** button that ends it at once. A deleted photo drops out of any link.

**From Review:** photos that are still waiting can be shared too, with **🔗 Share link** in the bigger view or **🔗 Share** for picked photos. A link stays with its photo: it keeps working after the photo is approved, and if the photo turns out to be a copy of one already on the site, the link opens the copy that was kept.

Share pages tell search engines to stay away, like the rest of the site.

## Pets

Dogs and cats can be family members. On the admin page, tick **Pet** when adding one, or use **This is a pet** on someone already listed (for example a dog that was added as a person). Switching clears that member's samples, since a face sample is no use for a dog, but keeps them tagged on their photos; those photos are offered first when you pick their new samples with **Pick from site photos**.

Faces can't be used for animals, so pets work differently: a small object detector (COCO-SSD) finds dogs and cats in each photo, and a general picture model (MobileNet v2) describes how each one looks. The review page suggests the pet whose samples look most alike, and only when one pet is clearly closer than the others. It goes by looks, so pets that look alike (two black labs, say) will often be mixed up or left unnamed; tap the box to say who it is and it learns from that. Five or more samples from different angles help. Both models run in your browser like face matching, and only load once the family has a pet. They're downloaded from Google's TensorFlow.js model storage into `public/vendor/pets` at build time (`scripts/vendor.mjs`), so the site doesn't fetch anything from outside when it runs.

## Suggested tags

**Playgrounds and kids' artwork.** Besides the object models above, search labels come from a third picture model, Apple's MobileCLIP-S0, which compares each photo with short phrases ("a photo of a playground", "a photo of a child's drawing") and adds the label `playground` or `artwork` when it's sure. Like the others it runs only in the browser; the model (about 23 MB, Apple's license kept beside it) and Microsoft's ONNX Runtime that runs it are copied onto the site at build time (`scripts/vendor.mjs`), so nothing is fetched from outside when it runs. The phrases are in `scripts/scene-words.py`, which turns them into `public/scene-words.js`; adding a phrase there (and raising `LABELS_VERSION` in `public/labels.js`) is how to teach it something new.

**Describe it.** Typing what a photo looks like ("kids on a beach at sunset", "a child holding a drawing") also shows a row of "Photos that look like …" above the usual results, found by the same picture model rather than by tags. Each photo's 512 numbers are saved when it's scanned (`photo_vectors`, `src/vectors.js`); the model's words half turns the search into numbers in the browser and the closest photos come first (`public/describe-search.js`, `public/looks-like.js`). The words half is 85 MB as published; `scripts/word-model.mjs` takes out its word-piece table at build time, so browsers load about 35 MB once and then only the few small files their words need. Phones ask before that first download. People's names, dates and ages in the search are left out of the description.

**Things to look for.** Admin › Things to look for lets a family add its own things for the scan to spot ("fishing", "lake house"), with an optional longer description. The admin's browser turns the words into the model's numbers, checks every photo's saved numbers right away (no rescan), shows a preview, and saves the matches as spotted labels with kind `look` (`src/look-for.js`, `public/look-for.js`, `public/admin-look-for.js`). New photos are checked during their scan. Each item is scored against the "anything else" phrases in `scene-words.js` (minus ones sharing its words) and counts at 0.6 or more. The preview shows possible matches to tick: only ticked photos get the label, and the unticked ones shown are kept off it (hidden, also for the built-in playground/artwork labels). Photos already tagged with the word, and the ticked ones, are saved as examples (`look_for.examples`, their average); an item with examples matches new photos by likeness to them (0.7) instead of by the words, and replaces the built-in scene check of the same name.

**Tag ideas.** Review suggests playground and artwork when spotted, the family's things to look for, and up to 3 of the family's own tags whose photos look most like the new one: each tag with 5 or more scanned photos gets an average (`src/tag-looks.js`, kept 3 hours), and a tag is suggested at likeness 0.7 or more (`public/tag-looks.js`).

**New photos are got ready in the background.** Nobody has to keep the Review page open while faces are found. A browser that has uploaded photos or opened Review keeps checking new photos one at a time on every page of the site, even with the tab in the background: it makes the thumbnail and the JPEG copy of iPhone photos, finds faces and pets, suggests tags and reads what's in the photo for search (`public/photo-helper.js`, `public/photo-check.js`). A small badge in the corner says how many are left. Other computers help too, quietly, while the site is on screen. The site hands each photo to one browser at a time (`src/photo-checks.js`, table `photo_checks`), so nothing is done twice, and the Review page then shows those photos with names and tag ideas ready. It needs one tab of the site open somewhere; with every tab closed it waits, and carries on next time. Face matching can't run on Cloudflare's servers (there's no face recognition service there that learns your family's faces), which is why it stays in the browser.

While the review page works through new photos, it also suggests tags for each one. Nothing is added until you tap a suggestion: in the bigger view they appear under the Tags box, and when you pick several photos the bar at the bottom lists the suggestions for them (tap one to add it to the picked photos it was suggested for).

- **From the picture:** the same picture models used for pets recognise scenes and things such as beach, lake, snow, mountains, camping, a cake, a surfboard, skis, a soccer ball, a jack-o'-lantern or a Christmas stocking (the full list is at the top of `public/autotag.js`). They can't recognise everything; there's no "Christmas tree" or "birthday cake" in what they were trained on, for example, so those come from the date instead.
- **From the date:** holidays (New Year's, Valentine's, Easter, Mother's and Father's Day, 4th of July, Halloween, Thanksgiving, Christmas Eve and Day, New Year's Eve), "birthday" when someone on the photo was born that day, and the season. Only used when the photo knows its own date, not when it's dated by the day it was sent.

**#birthday is added automatically** (`src/birthday-tags.js`): any photo taken on the birthday of someone tagged in it gets the tag without anyone tapping a suggestion, as soon as the person is tagged (and an hourly job catches emailed photos and older ones). It needs the photo's real day, so photos dated only to a month or year, or by the day they were sent, are skipped. Each photo is tagged once, so if you take #birthday off a photo it stays off.
- **Your spelling wins:** if the family already uses a tag that means the same (`the beach`, `xmas`, `fourth of july`, `autumn`), that one is suggested instead.

Everything runs in the browser; photos aren't sent to any outside service.

## Reviewing new photos

Anyone signed in can open **Review photos** (`/review`, linked at the top of every page), and everyone lands there after using the Upload page, on a **Just uploaded** tab with only their own photos. Family logins review the same way the admin does; only teaching face recognition (tapping a face box to save it as someone's sample), the Trash, senders, backup, merges and family settings need the admin password (`src/family-access.js`). Open it every so often. New photos show as a grid of small tiles. While the page is open, each one gets a small preview made for the timeline and its faces are matched against your family list; the names it finds appear along the bottom of the tile.

- **Many at once:** tap the circle in a tile's corner to pick it (shift-click picks a run on a computer), or use **Select all**. The bar at the bottom approves every picked photo with the names it found, and **Add or take off people and tags** adds or removes people and tags on all of them together. **Move to Trash** takes them off the site.
- **One at a time:** tap a tile to see it bigger or play a video, tick or untick names, fix the caption, tags or date, and choose **Save and approve**. When a photo has exactly one face and you confirm one name, that face is added as a new sample, so recognition keeps up as the kids grow.
- **Name a face it missed:** in the bigger view, tap any face box and choose who it is. That face is saved as a sample, so it is recognized next time.
- **All photos** (the second tab) lets you search and pick photos that were already approved, to add or take off people and tags in bulk.

**Deleting photos.** Anyone can open any photo and press **Delete** (or use **Move to Trash** on Review photos). The photo disappears for everyone straight away and goes to the **Trash** (`/trash`, linked from the admin pages), with its tags, people, faces, hearts and comments saved alongside it. From the Trash you can **Put back** a photo exactly as it was, or **Delete forever**. Anything left in the Trash for 30 days is removed for good by the daily job (files included). Family members can press **Undo** for 15 minutes after deleting; after that only the admin can put a photo back. Captions, dates and new people added on the photo screen also save straight away for everyone (new people are added without face recognition until the admin turns it on). Copies already saved to Dropbox are never deleted.

Until a photo is reviewed it still appears on the timeline, just without names and using the full-size image.

iPhone photos sometimes arrive as HEIC. They are stored as sent, but only Safari can display them, so review those on an iPhone, iPad, or Mac.

## Demo site

A tester password opens a demo of the site: the made-up Harper family (Dan, Megan, Lily, Owen,
Grandma June, Grandpa Ray and Biscuit the dog) with about 225 free stock photos from
[Pexels](https://www.pexels.com/license/) spread over 2017 to 2026, with dates, places, tags, people,
hearts and comments, so every page (albums, map, calendar, growing up, slideshow) has something
to show. Visitors can use every tool, admin ones included, but only inside the demo.

- **Set it up:** add a secret `DEMO_PASSWORD` (Settings → Variables and Secrets). People type it in the
  normal login box. Leave it unset and there is no demo.
- **Kept apart:** demo logins run against their own database (`DEMO_DB`, "family-photos-demo") and bucket
  (`DEMO_PHOTOS`, "family-photos-demo"); the family's database, photos, passwords, email and Dropbox
  backup aren't available to them at all. `wrangler deploy` creates both the first time.
- **Starts over** every night at 08:00 UTC, or when someone presses "Start the demo over" on the purple
  banner: changes are undone and uploads deleted. Emails to photos@ always go to the family's site, and
  Dropbox backup and outgoing emails are off in the demo.
- The first demo login downloads the stock photos (a progress box shows it, about a minute); after
  that they're kept in the demo bucket.

## Local development

```sh
cp .dev.vars.example .dev.vars   # local passwords
npx wrangler d1 migrations apply family-photos --local
npm run dev                      # http://localhost:8787
npm test
```

To simulate an incoming email locally:

```sh
curl -X POST "http://localhost:8787/cdn-cgi/handler/email?from=you@example.com&to=photos@example.com" --data-binary @message.eml
```
