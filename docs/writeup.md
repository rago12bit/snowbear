# Snowbear

**Made for everyone getting through chilly winters.**

Live app: https://main.d1pq658ujr46al.amplifyapp.com

## The problem

Winter brings three worries that hit the same city on the same nights:

- **Cold nights** for people sleeping outside. Night shelters run short of blankets, and donors don't know which ones need what.
- **Smog** that keeps children indoors. Parents and coaches can see today's AQI, but not when, or where, it will be clean enough to play.
- **Fog** that wrecks train connections. Anyone changing trains on a foggy night can't tell whether a late first train will cost them the second.

Each of these has data somewhere, scattered across government reports, monitors and timetables. Nobody turns it into a decision. Snowbear does: one clear answer for each worry, on one home screen.

## What it does

**Home: your day.** One card sums up the day: which shelters still need warm clothes, when to play outside, and whether your train connection is safe. **Listen** reads the day aloud, and you can ask Snowbear about your day in plain words.

**Blanket Run: warm clothes where they're needed**
- Every night shelter on one map (324 in Delhi today), straight from the shelter board's own occupancy report, with tonight's low temperature at each one.
- Tap a shelter for its beds, the chance of a free bed tonight (from its recent nights), who runs it and how to reach them.
- **Give** takes three taps and ends with a donation slip, so the shelter's own register matches.
- **Deliver a load:** pickups are planned together so the coldest, longest-waiting shelters are covered first with the least driving.
- **Find a warm bed:** the nearest shelter with space, filtered for women, families, children and more, with the government helpline 14461 one tap away.

**Clear Air: clean air to play in**
- Pick who's playing (kids, adults or asthma) and get a straight answer, such as "Wait till 3:30 PM", for each saved ground.
- Tap any hour to watch the smog move across the map, or tap any street to read its air.
- Plan ahead with the next five days, see the nearest monitor's last week, and get the best hour to play every morning (7 AM) and evening (6 PM).

**Fog Watch: trains you won't miss**
- Paste your booking messages and both trains fill in. The PNR and names are not kept.
- The track is coloured by the fog you'll pass through, and the answer is simple: "You'll make it, 99%."
- If the first train runs late, the answer flips to "Likely to miss" with Plan B, a later train with its own chance.
- Later trains, when to leave to meet someone, a wake-up before your stop, and one tap to tell family.

## The hard parts

1. **Two volunteers must never drive to the same load.** Every claim is a single conditional write to DynamoDB through an AppSync resolver, so exactly one claim can win. A held load that isn't delivered goes back to the pool automatically (a Lambda sweep every 15 minutes).
2. **Air forecasts alone can be badly off.** Every 30 minutes, each ground's forecast (the CAMS model) is checked against the nearest live government monitors. Monitors whose data has gone stale are dropped, and the model's error is spread from the stations by kriging and carried forward with a Kalman filter. The next 24 hours blend in a forecast from the nearest monitor's own last three days, made by **Chronos-Bolt**, Amazon's pretrained time-series model, running in a Lambda container. **Tested on the last 30 days** (151 mornings at 8 Delhi monitors), the window it picked beat the day's average 92% of the time.
3. **Indian Railways has no public live feed.** Riders on the same train keep each other posted, and your phone can work out the delay from where you are. Every step of the maths is shown ("How this is worked out"), and every journey is rechecked every 5 minutes, with a web push alert when a connection gets tight.

## Built on AWS

- **AWS Amplify (Gen 2):** hosting with deploys from GitHub, plus the backend.
- **Amazon Cognito:** sign-in.
- **AWS AppSync and Amazon DynamoDB:** data, including the conditional-write claims.
- **AWS Lambda:** shelter sync (every 6 hours), air checks (every 30 minutes), fog checks (every 5 minutes), claim sweep, morning and evening air reports, and route planning.
- **Amazon EventBridge Scheduler:** runs those jobs on time.
- **Amazon Location Service:** geocoding shelters and road routes for pickups.
- **Amazon Polly:** reads your day aloud.
- **Amazon Bedrock**
- **Chronos-Bolt** (Amazon's time-series model) in a Lambda container.
- **Amazon CloudWatch and Amazon SNS:** alarms and a dashboard for every background job.

## Data sources

The shelter board's (DUSIB) public occupancy report; Open-Meteo (CAMS air quality and visibility forecasts); OpenAQ monitors; Indian Railways timetables from the open datameet/railways dataset (CC0). Fog bands follow the India Meteorological Department, and AQI bands follow India's National AQI.

## What's next

Delhi is the first city because its shelter, air and rail data are public. The same three answers work for any city with chilly winters: add its shelter list, air monitors and rail routes, and Snowbear covers it.
