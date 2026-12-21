# Family Photos

A private photo timeline for your family. Everyone uploads photos on the site, or emails them to one address if that's easier, and they show up on a timeline sorted by the day they were taken, with who's in them, where they were taken, and any tags you add. Only people with the family password can see it, and search engines are kept out.

It runs in your own Cloudflare account, on your own web address, so the photos and the bill are yours and nothing is shared with anyone else. For most families the cost is the domain name (about $10 a year) plus storage, which is free for the first 10 GB and about 1.5 cents per GB each month after that.

## Set it up

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Naearls/family-photo-site)

Press the button and follow **[SETUP.md](SETUP.md)**. It takes about 20 to 30 minutes in a web browser and needs no programming.

When there's a new version, your site's admin page tells you what's in it and asks whether you'd like it. Nothing changes until you say so, and you can go back to the version before.

## What it does

- **Add photos the easy way.** Upload them on the site from a phone or computer, as many as you like at once. Paste an **iCloud Shared Album**, **Google Photos** album, **Google Drive**, **Dropbox** or **OneDrive** folder, or **WeTransfer** link and the site brings in every photo itself, in the background, and later only what's new. For family who'd rather not, emailing photos to one address works too: the subject becomes the caption, `#tags` are added, and `@names` tag people. Only addresses you approve can email photos in.
- **Works like an app on phones**, with no app store: put it on the home screen with its own icon. On Android, share photos straight from Google Photos to the site; on iPhone, a free Shortcut adds the site to the Share button.
- **Who's in it.** The site learns your family's faces (and pets) and suggests who's in each photo, even in videos. It leaves a face blank rather than guess wrong between look-alike kids, and you can draw a box around a face it missed. The matching happens in your own browser, so faces never go to an outside company.
- **Review new photos quickly.** One page to check who's in them, add tags, fix dates and approve. Sort by when photos were taken or uploaded, group them by upload or by place, pick several at once, and reuse the tags you just typed.
- **Search** in one box: "Emma beach 2024", "Christmas", "Owen age 3", a place like "Michigan" or "Outer Banks", or what's in the picture ("playground", "dog", "birthday cake"). Similar words count too (hugs finds hugging), or tick **Exact match only**. Show only photos, videos or PDFs.
- **Ways to look through photos:** the timeline, a **map** of where photos were taken, **albums** made automatically for trips, holidays and birthdays plus **your own albums** and a family **Favorites** album (tap ☆), a **calendar**, **On this day**, **Growing up** with a photo of each child near every birthday (and **Side by side**, a collage of the kids at the same age), **See more photos from this location**, **full screen** with pinch to zoom, a **slideshow** for a TV or spare tablet, and a printable **photo book**.
- **Record a story.** On any photo, tap **Record a story** and talk. The recording stays with the photo, so the kids can hear Grandma tell it in her own voice.
- **Hearts and comments**, an optional **Sunday email** of the week's new photos, and private **share links** for showing one photo or album to someone outside the family.
- **Videos, iPhone photos and PDFs** (report cards, drawings) work too.
- **The admin page** opens the more advanced features and upkeep: teaching face recognition, renaming or merging tags and names everywhere at once, who can email photos in, passwords, the Trash, a Dropbox backup, and updates.

For the technical details, see [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).
