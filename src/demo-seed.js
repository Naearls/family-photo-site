// The demo site's made-up family and its stock photos (see src/demo.js).
//
// The Harpers are invented: Dan and Megan, their kids Lily (born 2017) and Owen (born 2020),
// Grandma June and Grandpa Ray, and Biscuit the dog. Their photos are free stock photos from
// Pexels (https://www.pexels.com/license/: free to use and change, no attribution needed), so
// the people in them don't match from photo to photo; the names, dates, places, captions and
// tags are all made up. Photos are grouped in themed sets (holidays, birthdays, trips, sports)
// so the albums, map, calendar and growing-up pages have something real to show.
//
// Each set: { date, place, tags, photos: [[pexelsId, who, caption, extraTag?], ...] }
// "who" is a string of letters: D Dan, M Megan, L Lily, O Owen, J Grandma June, R Grandpa Ray,
// B Biscuit; F is the four of them (D M L O). Photos in one set are spread over the day (and over
// the following days for trips: `days`).

export const DEMO_SITE_NAME = 'Harper Family Photos';

export const PEOPLE = [
  { key: 'D', name: 'Dan', birthday: '1986-03-14' },
  { key: 'M', name: 'Megan', birthday: '1988-09-22' },
  { key: 'L', name: 'Lily', birthday: '2017-05-20' },
  { key: 'O', name: 'Owen', birthday: '2020-02-11' },
  { key: 'J', name: 'Grandma June', birthday: '1956-11-02' },
  { key: 'R', name: 'Grandpa Ray', birthday: '1954-07-08' },
  { key: 'B', name: 'Biscuit', birthday: '2021-02-01', pet: true },
];

// Quotes & stories (src/quotes.js): [kind, names, said_on, precision, body, note, added_by, attached Pexels ids?].
export const QUOTES = [
  ['quote', ['Lily'], '2019-08-03', 'month', 'Can I have more pasghetti?', 'Her word for spaghetti', 'Megan'],
  ['quote', ['Lily'], '2020-12-24', 'day', 'Santa can’t come down our chimney, we have a gas fireplace. He’ll have to use the doorbell.', 'Christmas Eve, very worried', 'Dan', ['6209510', '6209511']],
  ['quote', ['Lily'], '2022-04-17', 'day', 'When I grow up I want to be a veterinarian and a mermaid. Part time.', 'Easter brunch', 'Grandma June'],
  ['quote', ['Owen'], '2022-06-10', 'month', 'Grandpa is at the hostipal getting fixed.', 'His word for hospital', 'Megan'],
  ['quote', ['Owen'], '2023-03-02', 'day', 'My tummy is making thunder.', 'Right before dinner', 'Megan'],
  ['quote', ['Owen'], '2023-09-01', 'year', 'Lellow is my favorite color.', 'Yellow, of course', 'Dan'],
  ['story', ['Owen', 'Biscuit'], '2024-07-04', 'day', 'Owen decided Biscuit needed a bath, so he put him in the kiddie pool with a whole bottle of bubble bath. By the time we found them the bubbles were taller than Owen. Biscuit loved it. Owen told us, very seriously, that Biscuit asked for it.', 'The great bubble bath', 'Megan'],
  ['quote', ['Lily', 'Owen'], '2025-01-12', 'day', 'Lily: Owen, you can’t be the boss of me.\nOwen: I can be the boss of me though.', 'Arguing in the back seat', 'Dan'],
  ['story', ['Lily'], '2025-10-31', 'day', 'Lily handed out candy for the first time this year. She gave every kid a full-size bar and told them, "One each, because I’m generous." We ran out in twenty minutes.', 'Lily’s Halloween', 'Grandpa Ray'],
  ['quote', ['Owen'], '2026-05-20', 'day', 'Is it called a birthday because you were born in the day?', 'At Lily’s birthday party', 'Grandma June'],
];

// Addresses on example.com, a domain kept for examples, so nothing can ever be sent to them.
export const SENDERS = [
  { email: 'megan@example.com', name: 'Megan' },
  { email: 'dan@example.com', name: 'Dan' },
  { email: 'grandma.june@example.com', name: 'Grandma June' },
  { email: 'aunt.kate@example.com', name: 'Aunt Kate' },
];

// [lat, lon, label, names]: the names are what the live site would look up for the spot (src/places.js),
// so searching the demo for "Outer Banks" or "Colorado" works without asking OpenStreetMap.
const PLACES = {
  home: [40.0421, -83.0182, 'Clintonville, Columbus, Ohio', ['Clintonville', 'Columbus', 'Franklin County', 'Ohio', 'United States']],
  park: [40.0469, -83.0281, 'Whetstone Park, Columbus, Ohio', ['Whetstone Park', 'Clintonville', 'Columbus', 'Franklin County', 'Ohio', 'United States']],
  school: [40.0398, -83.0105, 'Indianola Elementary, Columbus, Ohio', ['Indianola Elementary', 'Clintonville', 'Columbus', 'Franklin County', 'Ohio', 'United States']],
  fields: [40.0702, -82.9803, 'Northern Lights Park, Columbus, Ohio', ['Northern Lights Park', 'Columbus', 'Franklin County', 'Ohio', 'United States']],
  grandparents: [40.2987, -83.0680, 'Delaware, Ohio', ['Delaware', 'Delaware County', 'Ohio', 'United States']],
  farm: [39.8842, -82.7535, 'Lynd Fruit Farm, Pickerington, Ohio', ['Lynd Fruit Farm', 'Pickerington', 'Fairfield County', 'Ohio', 'United States']],
  beach: [35.9574, -75.6241, 'Jennette\'s Pier, Nags Head, North Carolina', ['Jennette\'s Pier', 'Outer Banks', 'Nags Head', 'Dare County', 'North Carolina', 'United States']],
  smokies: [35.6542, -83.5800, 'Great Smoky Mountains National Park, Elkmont, Tennessee', ['Great Smoky Mountains National Park', 'Elkmont', 'Sevier County', 'Tennessee', 'United States']],
  rockies: [40.3428, -105.6836, 'Rocky Mountain National Park, Colorado', ['Rocky Mountain National Park', 'Grand County', 'Colorado', 'United States']],
};

// Who sent each set in (the sender's name, as the Upload page or an approved address would give it).
const SETS = [
  // ---- Lily is born, then Owen ----
  { date: '2017-05-21', place: 'home', tags: ['newborn', 'baby'], from: 'Dan', photos: [
    ['28680700', 'LM', 'Tiny toes', 'welcome home'], ['11517554', 'L', 'Lily, one day old', 'welcome home'],
    ['4005590', 'L', 'First nap at home'], ['9300612', 'DL', 'Dan on dad duty'], ['37298569', 'L', 'Bundled up'],
    ['35926645', 'ML', 'Megan and Lily'], ['30654962', 'L', 'Big yawn'],
  ], days: 12 },
  { date: '2017-07-15', place: 'park', tags: ['baby', 'summer'], from: 'Megan', photos: [['7919573', 'ML', 'First walk in the park']] },
  { date: '2017-09-10', place: 'home', tags: ['baby', 'milestones'], from: 'Megan', photos: [['40133580', 'L', 'Her first big laugh!']] },
  { date: '2017-11-30', place: 'home', tags: ['baby', 'winter'], from: 'Grandma June', photos: [['39931501', 'L', 'The booties Grandma knitted']] },
  { date: '2020-02-12', place: 'home', tags: ['newborn', 'baby'], from: 'Dan', photos: [
    ['28193051', 'O', 'Welcome to the world, Owen!', 'welcome home'], ['13167006', 'O', 'Sound asleep'],
    ['32844028', 'ODM', 'Holding on tight'], ['15511394', 'O', 'One week old'], ['7973599', 'O', 'Three weeks already'],
  ], days: 18 },

  // ---- Christmas ----
  { date: '2018-12-25', place: 'home', tags: ['christmas', 'presents'], from: 'Megan', photos: [
    ['10853959', 'L', 'Lily’s second Christmas'], ['5859763', 'DML', 'Christmas morning'],
  ] },
  { date: '2019-12-25', place: 'home', tags: ['christmas', 'presents'], from: 'Megan', photos: [
    ['6305602', 'L', 'Santa came!', 'christmas morning'], ['5522945', 'DML', 'Opening presents together'],
  ] },
  { date: '2020-12-25', place: 'home', tags: ['christmas', 'presents'], from: 'Dan', photos: [
    ['6209510', 'DML', 'Unwrapping the big one'], ['6209511', 'F', 'Owen’s first Christmas', 'christmas morning'],
  ] },
  { date: '2021-12-25', place: 'grandparents', tags: ['christmas', 'presents'], from: 'Grandma June', photos: [
    ['5859771', 'ML', 'What could it be?'], ['5859778', 'F', 'Christmas at Grandma and Grandpa’s', 'grandma and grandpa'],
    ['6032992', 'MO', 'Owen helping with the paper'],
  ] },
  { date: '2022-12-25', place: 'home', tags: ['christmas', 'presents'], from: 'Megan', photos: [
    ['5888529', 'ML', 'Lily’s new art set'], ['5888536', 'ML', 'So excited', 'christmas morning'], ['27086711', 'O', 'Owen and his new truck'],
  ] },
  { date: '2023-12-25', place: 'home', tags: ['christmas', 'presents'], from: 'Dan', photos: [
    ['27086895', 'LO', 'Swapping presents'], ['27086690', 'F', 'Merry Christmas from the Harpers', 'christmas morning'],
    ['6517871', 'LO', 'Presents for Grandma'],
  ] },
  { date: '2024-12-25', place: 'grandparents', tags: ['christmas', 'presents'], from: 'Grandma June', photos: [
    ['9628367', 'O', 'Owen opening his gift'], ['6667035', 'MLO', 'The kids made Mom a present', 'grandma and grandpa'],
    ['27086364', 'J', 'Grandma loved her scarf'],
  ] },
  { date: '2025-12-25', place: 'home', tags: ['christmas', 'presents'], from: 'Megan', photos: [
    ['14388439', 'L', 'Lily’s new book'], ['7423770', 'L', 'Surrounded by wrapping paper', 'christmas morning'], ['6690464', 'O', 'Lego!'],
  ] },

  // ---- Birthdays ----
  { date: '2019-05-20', place: 'home', tags: ['birthday', 'party'], from: 'Megan', photos: [
    ['8104171', 'L', 'Lily turns 2', 'cake'], ['6651864', 'L', 'Party horn practice'],
  ] },
  { date: '2021-05-20', place: 'home', tags: ['birthday', 'party'], from: 'Megan', photos: [
    ['7100324', 'L', 'Four candles!', 'cake'], ['7099916', 'L', 'Party hat on'], ['7155966', 'L', 'Lily and her friends'],
  ] },
  { date: '2022-02-11', place: 'home', tags: ['birthday', 'party'], from: 'Dan', photos: [
    ['12489331', 'O', 'Owen is 2!', 'balloons'], ['7155959', 'O', 'Big breath', 'balloons'],
  ] },
  { date: '2023-05-20', place: 'home', tags: ['birthday', 'party'], from: 'Grandma June', photos: [
    ['7600383', 'LO', 'Lily’s 6th birthday cake', 'cake'], ['7600421', 'L', 'Make a wish', 'cake'],
    ['7600428', 'LO', 'Party guests'], ['7600419', 'L', 'Birthday hats for everyone'],
  ] },
  { date: '2024-02-11', place: 'home', tags: ['birthday', 'party'], from: 'Megan', photos: [
    ['7099924', 'O', 'Birthday hugs for Owen'], ['7099954', 'OL', 'Party crew'], ['8104157', 'O', 'Owen turns 4'],
  ] },
  { date: '2025-05-20', place: 'park', tags: ['birthday', 'party'], from: 'Megan', photos: [
    ['7155982', 'L', 'Lily’s 8th birthday in the park'], ['7155950', 'L', 'Party games'], ['7155975', 'L', 'Cake time', 'cake'],
    ['8101706', 'LO', 'Best party ever'],
  ] },
  { date: '2026-02-11', place: 'home', tags: ['birthday', 'party'], from: 'Dan', photos: [
    ['8101717', 'O', 'Owen is 6!'], ['7423744', 'OL', 'Birthday cones'], ['7423748', 'O', 'Guess what we got you'],
  ] },

  // ---- Beach trips (Outer Banks) ----
  { date: '2022-06-18', place: 'beach', tags: ['beach', 'vacation', 'outer banks'], from: 'Megan', days: 4, photos: [
    ['8623946', 'F', 'First day at the beach'], ['8623320', 'F', 'Walking the shore'], ['8623333', 'F', 'Family photo by the water'],
    ['8892572', 'F', 'Splashing in the shallows'], ['35659803', 'LO', 'Sand castle crew'], ['2896301', 'ML', 'Shell hunting'],
    ['621766', 'DML', 'Evening walk'],
  ] },
  { date: '2024-06-15', place: 'beach', tags: ['beach', 'vacation', 'outer banks'], from: 'Dan', days: 5, photos: [
    ['36090195', 'F', 'Sunset walk'], ['40188564', 'F', 'Back at the Outer Banks'], ['34120065', 'F', 'Morning stroll'],
    ['35659774', 'F', 'Chasing waves'], ['35659784', 'LO', 'Racing to the water'], ['34146075', 'DO', 'Dan and Owen'],
    ['14349728', 'F', 'Beach day'], ['36391080', 'DO', 'Last night of the trip'], ['8576389', 'F', 'Sandy toes'],
    ['7506290', 'OB', 'Biscuit’s first beach trip'],
  ] },

  // ---- Halloween ----
  { date: '2019-10-31', place: 'home', tags: ['halloween', 'costumes'], from: 'Megan', photos: [
    ['9146935', 'L', 'Our little devil'], ['5859339', 'L', 'Ready for trick-or-treating', 'trick or treat'],
  ] },
  { date: '2021-10-31', place: 'home', tags: ['halloween', 'costumes'], from: 'Megan', photos: [
    ['9147157', 'L', 'Lily the angel'], ['9147706', 'LO', 'Owen’s first trick-or-treat', 'trick or treat'],
  ] },
  { date: '2022-10-31', place: 'home', tags: ['halloween', 'costumes'], from: 'Dan', photos: [
    ['9740426', 'L', 'Mummy Lily'], ['5590091', 'O', 'Little mummy'], ['9147705', 'LO', 'Halloween party', 'party'],
  ] },
  { date: '2023-10-31', place: 'home', tags: ['halloween', 'costumes'], from: 'Megan', photos: [
    ['9740361', 'L', 'Witches night out'], ['9740397', 'L', 'Decorating the porch'], ['9147632', 'O', 'Owen and his buddy'],
  ] },
  { date: '2024-10-31', place: 'home', tags: ['halloween', 'costumes', 'trick or treat'], from: 'Megan', photos: [
    ['5859570', 'LO', 'Skeleton squad'], ['5859615', 'LO', 'Resting between houses'], ['5859616', 'L', 'Checking the candy haul'],
  ] },
  { date: '2025-10-31', place: 'home', tags: ['halloween', 'costumes'], from: 'Dan', photos: [
    ['14122088', 'O', 'Boo!'], ['5604928', 'LO', 'Costume parade', 'trick or treat'],
  ] },

  // ---- Thanksgiving at Grandma and Grandpa's ----
  { date: '2018-11-22', place: 'grandparents', tags: ['thanksgiving', 'family dinner', 'grandma and grandpa'], from: 'Grandma June', photos: [
    ['5848012', 'R', 'Grandpa carving the turkey'], ['5591189', 'DMLJR', 'Thanksgiving dinner'],
  ] },
  { date: '2021-11-25', place: 'grandparents', tags: ['thanksgiving', 'family dinner', 'grandma and grandpa'], from: 'Grandma June', photos: [
    ['5591231', 'DMLOJR', 'Everyone around the table'], ['5591232', 'J', 'Grandma’s famous roast'], ['5848062', 'DMJR', 'A toast to family'],
  ] },
  { date: '2023-11-23', place: 'grandparents', tags: ['thanksgiving', 'family dinner'], from: 'Megan', photos: [
    ['5791665', 'OL', 'The kids’ table'], ['5791659', 'OJ', 'Owen and Grandma June'], ['5791675', '', 'Dinner is served'],
  ] },
  { date: '2025-11-27', place: 'grandparents', tags: ['thanksgiving', 'family dinner', 'grandma and grandpa'], from: 'Dan', photos: [
    ['30208568', 'DMLOJR', 'Thanksgiving 2025'], ['30208579', 'DMLOJR', 'So much to be thankful for'],
    ['3171151', 'DMLO', 'Everyone helping in the kitchen'],
  ] },

  // ---- Camping in the Smokies ----
  { date: '2023-08-12', place: 'smokies', tags: ['camping', 'smokies'], from: 'Dan', days: 4, photos: [
    ['35840887', 'F', 'Made it to the campsite'], ['10601360', '', 'Home for the week'], ['9303991', 'LO', 'Tent inspectors'],
    ['9212502', 'F', 'Camping crew'], ['9210465', 'F', 'Around the campfire', 'campfire'], ['9212496', 'DO', 'Marshmallow lessons', 'campfire'],
    ['9212494', 'O', 'Perfectly toasted', 'campfire'], ['9210489', 'LO', 'Fire watchers', 'campfire'], ['35840886', 'F', 'Morning hike'],
    ['35840883', 'MO', 'Breakfast outside'], ['9304005', 'LO', 'Log balancing'], ['17192955', '', 'Tents at dusk'],
    ['4484242', 'DM', 'After the kids went to sleep', 'campfire'], ['20027665', 'O', 'Owen’s camp chair'],
  ] },

  // ---- First days of school ----
  { date: '2022-08-23', place: 'school', tags: ['first day of school', 'school', 'kindergarten'], from: 'Megan', photos: [
    ['39481653', 'L', 'Lily’s first day of kindergarten!'], ['15798236', 'ML', 'Megan walking Lily in'], ['8500341', 'L', 'Big kid now'],
  ] },
  { date: '2023-08-22', place: 'school', tags: ['first day of school', 'school'], from: 'Megan', photos: [
    ['10646434', 'L', 'First grade, here we come'], ['8423934', 'L', 'Lily (front row) and her class'],
  ] },
  { date: '2024-08-21', place: 'school', tags: ['first day of school', 'school'], from: 'Dan', photos: [
    ['4872003', 'L', 'Off to second grade'], ['8500423', 'L', 'Back with her friends'],
  ] },
  { date: '2025-08-20', place: 'school', tags: ['first day of school', 'school'], from: 'Megan', photos: [
    ['8499536', 'O', 'Owen’s first day of kindergarten!', 'kindergarten'], ['8500649', 'O', 'Ready to go', 'kindergarten'],
    ['8499600', 'O', 'New backpack'], ['8500284', 'O', 'His classroom'], ['8500421', 'LO', 'Walking in together'],
  ] },

  // ---- Snow days ----
  { date: '2019-01-20', place: 'park', tags: ['snow', 'winter'], from: 'Dan', photos: [['4815966', 'L', 'Lily’s first real snow']] },
  { date: '2021-02-07', place: 'home', tags: ['snow', 'winter'], from: 'Megan', photos: [
    ['6617704', 'L', 'Snow day!'], ['5643012', 'LO', 'Owen tries the snow'],
  ] },
  { date: '2022-01-17', place: 'park', tags: ['snow', 'winter'], from: 'Megan', photos: [
    ['27642769', 'LO', 'Shoveling helpers'], ['27642787', 'LO', 'Building a snow fort'], ['27642780', 'LO', 'Sled race', 'sledding'],
  ] },
  { date: '2024-01-16', place: 'park', tags: ['snow', 'winter', 'sledding'], from: 'Dan', photos: [
    ['27642796', 'LO', 'Down the big hill'], ['27642802', 'LO', 'One more time!'], ['27642792', 'LO', 'Giggles'],
  ] },
  { date: '2025-01-11', place: 'park', tags: ['snow', 'winter'], from: 'Megan', photos: [
    ['30860426', 'O', 'Owen’s solo run', 'sledding'], ['30003587', 'O', 'Snow angel time'], ['36167702', 'LO', 'Clearing the driveway'],
  ] },
  { date: '2026-01-25', place: 'park', tags: ['snow', 'winter', 'sledding'], from: 'Dan', photos: [['27642806', 'LO', 'First snow of 2026']] },

  // ---- Easter egg hunts ----
  { date: '2019-04-21', place: 'grandparents', tags: ['easter', 'egg hunt'], from: 'Grandma June', photos: [
    ['7169391', 'L', 'Lily’s first egg hunt'], ['7169573', 'L', 'Found one!'],
  ] },
  { date: '2021-04-04', place: 'grandparents', tags: ['easter', 'egg hunt'], from: 'Grandma June', photos: [
    ['7169571', 'L', 'Searching the garden'], ['36916877', 'L', 'Basket filling up'],
  ] },
  { date: '2022-04-17', place: 'home', tags: ['easter', 'egg hunt'], from: 'Megan', photos: [
    ['7168890', 'L', 'Lily and her cousin'], ['7169734', 'L', 'Egg count'],
  ] },
  { date: '2024-03-31', place: 'park', tags: ['easter', 'egg hunt'], from: 'Megan', photos: [
    ['36916875', 'L', 'Easter in the park'], ['7169707', 'O', 'Owen’s basket'], ['7169706', 'L', 'Every color'],
  ] },
  { date: '2025-04-20', place: 'home', tags: ['easter', 'egg hunt'], from: 'Dan', photos: [
    ['7281965', 'L', 'Easter morning'], ['7281802', 'L', 'Chocolate eggs!'],
  ] },

  // ---- With Grandma and Grandpa ----
  { date: '2018-08-05', place: 'grandparents', tags: ['grandma and grandpa', 'visits'], from: 'Grandma June', photos: [['8307532', 'JRL', 'Playtime at Grandma’s']] },
  { date: '2019-03-10', place: 'park', tags: ['grandma and grandpa', 'park'], from: 'Grandma June', photos: [['7854107', 'RL', 'Walk with Grandpa']] },
  { date: '2020-07-08', place: 'grandparents', tags: ['grandma and grandpa', 'visits'], from: 'Grandma June', photos: [['5637736', 'JRLO', 'Grandpa Ray’s birthday visit']] },
  { date: '2021-06-20', place: 'grandparents', tags: ['grandma and grandpa', 'visits'], from: 'Megan', photos: [['8317785', 'JRLO', 'Father’s Day at Grandpa’s']] },
  { date: '2021-10-10', place: 'grandparents', tags: ['grandma and grandpa', 'baking'], from: 'Grandma June', photos: [
    ['8317880', 'JRLO', 'Baking with Grandma'], ['8317881', 'L', 'Lily, head chef'],
  ] },
  { date: '2022-03-06', place: 'grandparents', tags: ['grandma and grandpa', 'visits'], from: 'Grandma June', photos: [['8307717', 'JRLO', 'Looking at old photo albums']] },
  { date: '2022-12-30', place: 'grandparents', tags: ['grandma and grandpa', 'games'], from: 'Grandma June', photos: [['7799549', 'JRLO', 'Game night']] },
  { date: '2023-04-15', place: 'grandparents', tags: ['grandma and grandpa', 'visits'], from: 'Grandma June', photos: [
    ['8307547', 'JRLO', 'Couch cuddles'], ['7799614', 'JRLO', 'Story time'],
  ] },
  { date: '2023-07-08', place: 'grandparents', tags: ['grandma and grandpa', 'camping'], from: 'Grandma June', photos: [['10433256', 'RO', 'Backyard campout with Grandpa']] },
  { date: '2024-02-25', place: 'grandparents', tags: ['grandma and grandpa', 'baking'], from: 'Grandma June', photos: [
    ['8317830', 'JLO', 'Grandma makes everyone laugh'], ['8317883', 'JRLO', 'Pancake Sunday'],
  ] },
  { date: '2024-09-14', place: 'grandparents', tags: ['grandma and grandpa', 'hiking'], from: 'Dan', photos: [
    ['10419939', 'RO', 'Owen and Grandpa in the woods'], ['10419947', 'RO', 'Trail buddies'],
  ] },
  { date: '2025-03-02', place: 'grandparents', tags: ['grandma and grandpa', 'sleepover'], from: 'Grandma June', photos: [['8317834', 'JRLO', 'Sleepover at Grandma’s']] },
  { date: '2025-08-10', place: 'grandparents', tags: ['grandma and grandpa', 'camping'], from: 'Grandma June', photos: [['32307801', 'JO', 'Grandma’s campout']] },
  { date: '2026-03-08', place: 'grandparents', tags: ['grandma and grandpa', 'visits'], from: 'Grandma June', photos: [['8307534', 'JRLO', 'Sunday visit']] },

  // ---- Pumpkin patch ----
  { date: '2020-10-10', place: 'farm', tags: ['pumpkin patch', 'fall'], from: 'Megan', photos: [
    ['29564264', 'O', 'Owen’s first pumpkin patch'], ['39957166', '', 'So many pumpkins'],
  ] },
  { date: '2022-10-15', place: 'farm', tags: ['pumpkin patch', 'fall'], from: 'Dan', photos: [
    ['20707153', '', 'Picking out our pumpkins'], ['34369749', '', 'Harvest time'],
  ] },
  { date: '2024-10-12', place: 'farm', tags: ['pumpkin patch', 'fall'], from: 'Megan', photos: [['30378129', '', 'Back at the farm']] },
  { date: '2025-10-11', place: 'farm', tags: ['pumpkin patch', 'fall'], from: 'Megan', photos: [['40250110', '', 'Pumpkin patch 2025']] },

  // ---- Biscuit the dog (joined the family in April 2021) ----
  { date: '2021-04-17', place: 'home', tags: ['biscuit', 'dog', 'puppy'], from: 'Megan', photos: [
    ['11633162', 'LB', 'Meet Biscuit!'], ['33473113', 'LB', 'First day home'],
  ] },
  { date: '2021-06-05', place: 'park', tags: ['biscuit', 'dog', 'park'], from: 'Megan', photos: [['4453135', 'LB', 'Biscuit’s first trip to the park']] },
  { date: '2022-05-01', place: 'home', tags: ['biscuit', 'dog', 'backyard'], from: 'Dan', photos: [
    ['10758392', 'OB', 'Here he comes!'], ['5264088', 'OB', 'Owen takes care of Biscuit'],
  ] },
  { date: '2022-09-18', place: 'home', tags: ['biscuit', 'dog'], from: 'Megan', photos: [
    ['7085913', 'LB', 'Best friends'], ['14183892', 'LB', 'Lily and Biscuit'],
  ] },
  { date: '2023-03-12', place: 'park', tags: ['biscuit', 'dog', 'park'], from: 'Dan', photos: [
    ['19869637', 'OB', 'Rest stop'], ['5732498', 'OB', 'Fetch practice'],
  ] },
  { date: '2023-11-05', place: 'home', tags: ['biscuit', 'dog'], from: 'Megan', photos: [
    ['13804401', 'OB', 'Goodnight kiss'], ['17267274', 'OB', 'Rainy Sunday'],
  ] },
  { date: '2024-05-26', place: 'park', tags: ['biscuit', 'dog', 'park'], from: 'Megan', photos: [
    ['4453118', 'LB', 'Zoomies'], ['9428710', 'OB', 'Owen and Biscuit in the grass'],
  ] },
  { date: '2025-09-07', place: 'park', tags: ['biscuit', 'dog', 'park'], from: 'Dan', photos: [
    ['12453614', 'OB', 'Waiting for the ball'], ['4971372', 'OB', 'Meadow walk'],
  ] },

  // ---- Owen's soccer ----
  { date: '2023-09-16', place: 'fields', tags: ['soccer', 'game day'], from: 'Dan', photos: [
    ['8813572', 'O', 'Owen’s first soccer practice'], ['8813568', 'O', 'Getting the hang of it'],
  ] },
  { date: '2024-04-20', place: 'fields', tags: ['soccer', 'game day'], from: 'Dan', photos: [
    ['13097389', 'O', 'Spring season'], ['10347890', 'O', 'Big kick!'],
  ] },
  { date: '2024-09-21', place: 'fields', tags: ['soccer', 'game day'], from: 'Megan', photos: [
    ['8941618', 'O', 'Fall season opener'], ['8941577', 'O', 'Owen in the middle'], ['8941649', 'O', 'He scored!', 'goal'],
    ['8941579', 'O', 'Team Blue'],
  ] },
  { date: '2025-05-03', place: 'fields', tags: ['soccer', 'game day'], from: 'Dan', photos: [
    ['36871438', 'O', 'Saturday game'], ['36871434', 'O', 'Running for the ball'], ['3997719', 'O', 'Game ball', 'goal'],
  ] },
  { date: '2025-10-04', place: 'fields', tags: ['soccer', 'game day'], from: 'Megan', photos: [
    ['32709238', 'O', 'Evening game'], ['8927012', 'O', 'Charging the net', 'goal'],
  ] },

  // ---- Hiking in Colorado ----
  { date: '2025-07-12', place: 'rockies', tags: ['hiking', 'colorado', 'vacation'], from: 'Dan', days: 5, photos: [
    ['35641254', 'F', 'First view of the Rockies'], ['27666844', 'DLO', 'Top of the hill'], ['1157386', 'DO', 'Owen on Dan’s shoulders'],
    ['7625110', 'F', 'Into the forest'], ['7624986', 'F', 'Trail day two'], ['7624836', 'DM', 'Which way?'],
    ['5630420', 'MO', 'Megan and Owen'], ['1469880', 'DO', 'Heading down'], ['13265126', 'LO', 'The kids lead the way'],
    ['22065051', 'F', 'Crossing the creek'], ['14809947', 'MO', 'Hugs at the summit'], ['35756331', '', 'Sunset in the mountains'],
  ] },

  // ---- At the park ----
  { date: '2018-06-09', place: 'park', tags: ['park', 'playground'], from: 'Megan', photos: [['19230068', 'L', 'Lily’s first time down the slide']] },
  { date: '2018-09-15', place: 'park', tags: ['park', 'playground'], from: 'Dan', photos: [['9870338', 'L', 'Higher!']] },
  { date: '2019-07-13', place: 'park', tags: ['park', 'summer'], from: 'Aunt Kate', photos: [['16056918', 'L', 'Swinging with Aunt Kate']] },
  { date: '2020-05-30', place: 'park', tags: ['park', 'bike'], from: 'Dan', photos: [['8535922', 'L', 'Riding without training wheels!', 'milestones']] },
  { date: '2021-08-14', place: 'park', tags: ['park', 'playground'], from: 'Megan', photos: [
    ['8535898', 'O', 'Owen exploring'], ['4047581', 'O', 'Owen’s race car'],
  ] },
  { date: '2022-07-09', place: 'park', tags: ['park', 'playground', 'summer'], from: 'Megan', photos: [
    ['5859828', 'LO', 'Spiral slide'], ['19230244', 'O', 'Big smile'],
  ] },
  { date: '2023-06-17', place: 'park', tags: ['park', 'playground'], from: 'Dan', photos: [
    ['17153903', 'O', 'Climbing'], ['8535642', 'O', 'Owen on the swings'],
  ] },
  { date: '2024-07-20', place: 'park', tags: ['park', 'summer'], from: 'Aunt Kate', photos: [
    ['16850890', 'LO', 'Playground after camp'], ['5704231', 'O', 'Sandbox time'],
  ] },
];

// Hearts and comments left on a few photos (by Pexels id), so those features show too.
export const SOCIAL = [
  { photo: '11517554', hearts: ['Grandma June', 'Grandpa Ray', 'Aunt Kate'], comments: [['Grandma June', 'She is perfect. Look at that hair!'], ['Aunt Kate', 'Can’t wait to meet her!']] },
  { photo: '28193051', hearts: ['Grandma June', 'Aunt Kate'], comments: [['Grandpa Ray', 'Welcome, little man.']] },
  { photo: '27086690', hearts: ['Grandma June', 'Grandpa Ray'], comments: [['Grandma June', 'Love this one. Can you print it for the fridge?']] },
  { photo: '8623333', hearts: ['Grandma June', 'Aunt Kate', 'Dan'], comments: [['Aunt Kate', 'Frame-worthy!']] },
  { photo: '39481653', hearts: ['Grandma June', 'Grandpa Ray', 'Aunt Kate'], comments: [['Grandpa Ray', 'Where did the time go?'], ['Megan', 'I cried in the car after drop-off 😅']] },
  { photo: '8499536', hearts: ['Grandma June', 'Grandpa Ray'], comments: [['Grandma June', 'So grown up!']] },
  { photo: '11633162', hearts: ['Aunt Kate', 'Dan'], comments: [['Aunt Kate', 'BISCUIT! 🐶']] },
  { photo: '8941649', hearts: ['Grandpa Ray', 'Dan', 'Megan'], comments: [['Grandpa Ray', 'That’s my grandson!']] },
  { photo: '35641254', hearts: ['Grandma June'], comments: [['Grandma June', 'What a view. Glad you all had fun.']] },
  { photo: '5591231', hearts: ['Megan', 'Dan'], comments: [['Megan', 'Best stuffing ever, Mom.']] },
];

// ---- Expanding the sets into photo rows ----

const pad = (n) => String(n).padStart(2, '0');
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Small, repeatable nudge (up to ~400 m) so photos taken at one place don't all sit on one pin. */
function jitter(seed) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 1000) / 1000 - 0.5;
}

/** Where a demo photo's files go in its own storage bucket (never the family's). */
export const demoKeys = (pexelsId, takenAt) => ({
  r2_key: `originals/${takenAt.slice(0, 4)}/demo-${pexelsId}.jpg`,
  thumb_key: `thumbs/${takenAt.slice(0, 4)}/demo-${pexelsId}.jpg`,
});

/** Pexels image addresses: a large copy for viewing and a small one for the timeline. */
export const pexelsUrls = (id) => ({
  full: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=1600`,
  thumb: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=500`,
});

/** Every demo photo as { id, pexelsId, taken_at, lat, lon, caption, sender, tags, people, batch_id, r2_key, thumb_key }. */
export function demoPhotos() {
  const names = Object.fromEntries(PEOPLE.map((p) => [p.key, p.name]));
  const out = [];
  for (const set of SETS) {
    const [lat, lon, place_label, placeNames] = PLACES[set.place];
    const days = set.days || 1;
    set.photos.forEach(([pexelsId, who, caption, extra], i) => {
      const day = addDays(set.date, Math.floor((i * days) / set.photos.length));
      const minutes = 9 * 60 + 30 + ((i * 47) % 600); // spread over the day, 9:30 onwards
      const taken_at = `${day}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00`;
      const keys = [...new Set((who || '').replace('F', 'DMLO').split(''))].filter((k) => names[k]);
      out.push({
        id: `demo-${pexelsId}`, pexelsId, taken_at,
        lat: Math.round((lat + jitter(pexelsId + 'a') * 0.008) * 1e5) / 1e5,
        lon: Math.round((lon + jitter(pexelsId + 'o') * 0.008) * 1e5) / 1e5,
        caption, sender: set.from, place_label, place_names: JSON.stringify(placeNames),
        tags: [...new Set([...set.tags, ...(extra ? [extra] : [])])],
        people: keys.map((k) => names[k]),
        batch_id: `demo-${set.date}-${set.place}`,
        ...demoKeys(pexelsId, taken_at),
      });
    });
  }
  return out;
}
