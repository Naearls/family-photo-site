# Family Photos

A private photo timeline for your family. Everyone uploads photos on the site, or emails them to one address if that's easier, and they show up on a timeline sorted by the day they were taken, with who's in them, where they were taken, and any tags you add. Only people with the family password can see it, and search engines are kept out.

It runs in your own Cloudflare account, on your own web address, so the photos and the bill are yours and nothing is shared with anyone else. For most families the cost is the domain name (about $10 a year) plus storage, which is free for the first 10 GB and about 1.5 cents per GB each month after that.

## Set it up

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Naearls/family-photo-site)

Press the button and follow **[SETUP.md](SETUP.md)**. It takes about 20 to 30 minutes in a web browser and needs no programming.

When there's a new version, your site's admin page tells you what's in it and asks whether you'd like it. Nothing changes until you say so, and you can go back to the version before.

## What it does

- **Add photos the easy way.** Upload them on the site from a phone or computer, as many as you like at once. For family who'd rather not, emailing photos to one address works too: the subject becomes the caption, `#tags` are added, and `@names` tag people. Only addresses you approve can email photos in.
- **Who's in it.** The site learns your family's faces (and pets) and suggests who's in each photo. The matching happens in your own browser, so faces never go to an outside company.
- **Record a story.** On any photo, tap **Record a story** and talk. The recording stays with the photo, so the kids can hear Grandma tell it in her own voice.
- **Ways to look through photos:** the timeline, a **map** of where photos were taken, **albums** made automatically for trips, holidays and each child's birthdays, a **calendar**, a **growing up** view on the timeline with a photo of each child for every year, a **slideshow** for a TV or spare tablet, and a printable **photo book**.
- **Search** in one box: "Emma beach 2024", "Christmas", "Owen age 3".
- **Hearts and comments**, an optional **Sunday email** of the week's new photos, and private **share links** for showing one photo or album to someone outside the family.
- **Videos, iPhone photos and PDFs** (report cards, drawings) work too.
- **The admin page** opens the more advanced features and upkeep: teaching face recognition, who can email photos in, passwords, the Trash, a Dropbox backup, and updates.

For the technical details, see [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md).
