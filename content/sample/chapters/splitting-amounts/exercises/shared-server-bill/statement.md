# Billing teams for the servers they share

Your company gets one bill a month for servers that 60 teams share. Design a system that splits the bill by how much each team used, so every team can see what it owes and why.

It should:

- Collect each team's usage on every server, every hour.
- Split the monthly bill so the teams' charges add up to it exactly.
- Show a team which servers and days made up its charge.
- Count usage that arrives late, up to 3 days after the hour it covers.
- Handle a corrected bill after the teams have been charged.

Assume 3,000 servers, and that about 10 teams use each one in any hour. Servers also sit idle for part of the month, and the bill still includes that time.

Cover what the system needs to do, the data you'd store, what happens when something fails, and the choices you made.
