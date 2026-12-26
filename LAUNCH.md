# Launch kit — Web Task Agent v0.6.0

Nothing here has been posted. The owner posts everything, by hand, from their own accounts. Lead with the result, never with a request for stars, and do not ask anyone to upvote.

`check` is in the v0.6.0 release. The commands below build from GitHub, because the package is not on npm.

## The finding

An AI model wrote 25 cited sentences about space telescopes from memory, in one pass. Each cited page was then opened by code, with no AI involved.

- 12 sentences matched their page, 7 matched in part, 3 did not match, and 3 pages could not be read.
- The report said Hubble made "more than 1.6 million observations". The NASA page it cites says 1.7 million.
- The report said ordinary atoms make up "only 4.6%" of the universe. The NASA page it cites says "about 5%".

Anyone can repeat it:

```bash
git clone https://github.com/OthmaneBlial/web-task-agent.git
cd web-task-agent
npm ci
npm run start -- check examples/check/space-telescopes.md --html space.html
```

**Say this too.** It is one report on one topic, written by Claude Opus 5.6, so it says nothing about error rates in general. The checker was improved after its first run on this report, and the counts come from the final version. Pages change, so a later run can differ. A match does not prove that a source, claim, or decision is true.

## Links and media

- Result: https://othmaneblial.github.io/web-task-agent/sample-check.html
- Playground: https://othmaneblial.github.io/web-task-agent/check.html
- Source: https://github.com/OthmaneBlial/web-task-agent
- Accuracy and misses: [evaluation/check/RESULTS.md](evaluation/check/RESULTS.md)
- 21-second video: [GIF](docs/assets/result.gif), [MP4](docs/assets/result.mp4). It replays saved output from the real run. The build time of the first run is not shown.
- Social image, 1280x640: [social-preview.png](docs/assets/social-preview.png)

## Before day 1

- [ ] Run the README command in an empty folder on a second computer.
- [ ] Open the three site links signed out, on a phone.
- [ ] Upload the social image in the repository settings.
- [ ] Set the description: "Check whether the pages an AI report cites really contain its quotes, numbers, dates and names."
- [ ] Set the topics: `fact-checking`, `citations`, `ai-agents`, `deep-research`, `llm`, `cli`, `claude-code`, `codex`.
- [ ] Decide on an npm release. `npx web-task-agent check` is easier to share than the GitHub form, and v0.6.0 is ready to publish.

## Seven days

Write down stars, unique visitors and clones from GitHub's traffic page each evening. 1,000 stars is an ambition, not a forecast.

| Day | Channel | Metric | Follow-up |
| --- | --- | --- | --- |
| 1, Tuesday | Show HN | Comments with a real report or a wrong verdict | Answer every comment for 4 hours. Turn each wrong verdict into a test case the same day |
| 2 | X | Clicks to the sample result | Reply with the fix for the best bug from day 1 |
| 3 | r/ClaudeAI | People who ran the skill | Fix the first install problem reported, then say so in the thread |
| 4 | LinkedIn | Comments from people who review reports at work | Ask one of them which report format failed |
| 5 | Newsletters | Replies or a listing | None. Do not send a reminder this week |
| 6 | r/commandline, awesome-claude-code | Issues opened, form accepted by the bot | Label good first issues from what people asked for |
| 7 | Follow-up on X and LinkedIn: what people broke | New evaluation cases added | Publish the new test results, with the misses |

Stop and fix first if the README command fails for two people, or if someone shows an altered number marked FOUND in ordinary use.

## Day 1: Show HN

**Write the final text yourself.** The [HN guidelines](https://news.ycombinator.com/newsguidelines.html) say not to put generated or AI-edited text in posts or comments. The draft below was written with AI, so use it as a list of facts and post your own words. The [Show HN rules](https://news.ycombinator.com/showhn.html) also ask you not to have friends upvote or comment.

Title: `Show HN: Check if the pages an AI report cites really say what it claims`

URL: https://github.com/OthmaneBlial/web-task-agent

> Research agents give you reports full of links, and I kept trusting the links without opening them. This opens them for you. For each cited sentence it looks for the quotes, numbers, dates and names on the page and shows the closest passage next to the claim.
>
> I had a model write 25 cited sentences about space telescopes from memory. 12 matched, 7 matched in part, 3 didn't, and 3 pages couldn't be read. One said Hubble made 1.6 million observations; the NASA page it links to says 1.7 million.
>
> There is no model in the checker. It parses numbers and dates, requires quotes word for word, and tries to notice when a figure on the page belongs to something else. So it misses paraphrases: 0 of 8 in my tests came back as found. Many sites also refuse automated requests, and it reports those as unreadable instead of guessing.
>
> I'd like to see reports where it gets the verdict wrong.

## Day 2: X

Attach the MP4.

> An AI wrote a report with 25 citations. I opened every link with a script.
>
> Report: Hubble made "more than 1.6 million observations"
> The NASA page it cites: 1.7 million
>
> 12 matched, 7 partly, 3 didn't, 3 couldn't be read. See all 25:
> https://othmaneblial.github.io/web-task-agent/sample-check.html

Reply to your own post:

> It runs locally with no API key and no AI model. It compares words, so it misses paraphrases, and it never calls a claim false.
>
> npx --yes github:OthmaneBlial/web-task-agent check report.md

## Day 3: r/ClaudeAI

Reddit's rules could not be read automatically. Open the subreddit's rules on the day, and skip it if self-made tools are not allowed.

Title: `I made a skill that has Claude check its own citations before handing over a report`

> When Claude writes a report with links, the links are usually real pages, but the number in the sentence isn't always the number on the page.
>
> This skill makes it run a checker first. The checker is ordinary code, not another model. It opens each link and marks the sentence found, partial, not found or unreadable, with the passage from the page. Claude then fixes the mismatches and tells you what stayed unchecked.
>
> On a 25-citation test report, 12 matched, 7 partly, 3 didn't, and 3 pages refused to load. It misses paraphrases, so "not found" means "go and look", not "wrong".
>
> I made it, it's free and MIT licensed. Skill and code: https://github.com/OthmaneBlial/web-task-agent
>
> What do you do today to check citations?

## Day 4: LinkedIn

Attach the social image or the MP4.

> A citation tells you where to look. It doesn't tell you someone looked.
>
> I had an AI write 25 cited sentences about space telescopes, then checked every link with code. 12 sentences matched their page. 7 matched in part. 3 didn't. 3 pages couldn't be read.
>
> One example: the report says Hubble has made more than 1.6 million observations. The NASA page it cites says 1.7 million. It's a small difference, and nobody would notice it without opening the page.
>
> The tool puts each claim beside the passage from its source, so a reviewer spends time on the mismatches. It doesn't decide what is true, and it misses paraphrases. It's free and runs on your computer.
>
> Full result: https://othmaneblial.github.io/web-task-agent/sample-check.html
>
> If you review AI-written reports at work, how do you check the sources?

## Day 5: newsletters

Send one message each to [Changelog News](https://changelog.com/news/submit) (needs an account), [Console](https://console.dev/) and [Node Weekly](https://nodeweekly.com/). Check each site for its current submission address first.

Subject: `Open-source CLI that checks whether cited pages contain what a report claims`

> Hello,
>
> Web Task Agent is a free command line tool that opens every link in an AI-written report and shows whether the page contains the quotes, numbers, dates and names credited to it. It uses no AI model and needs no API key.
>
> In a 25-citation test report, 3 sentences did not match their source, including one that gave 1.6 million where the cited NASA page says 1.7 million. The full result and the known misses are public.
>
> Result: https://othmaneblial.github.io/web-task-agent/sample-check.html
> Source, MIT: https://github.com/OthmaneBlial/web-task-agent
>
> I'm the author and happy to answer questions.

## Day 6: r/commandline and awesome lists

Check the subreddit's rules on the day.

Title: `check: a CLI that opens the links in a Markdown report and tells you which numbers aren't on the page`

> It reads Markdown from a file or stdin and prints a verdict per cited sentence with the closest passage from the page. It has `--json`, `--html`, and `--fail-on not-found` for scripts. It respects robots.txt and treats pages it can't read as unknown, not as failures.
>
> `npx --yes github:OthmaneBlial/web-task-agent check report.md`
>
> It compares words, so paraphrases come back as not found. PDFs aren't supported yet. I wrote it, and I'm looking for Markdown it parses badly.

Awesome lists, with the rules they published on 26 December 2026:

| List | Can submit now? | Rule |
| --- | --- | --- |
| [awesome-claude-code](https://github.com/hesreallyhim/awesome-claude-code) | Yes | A person fills in the web form. No pull requests, no `gh`. The project must be 14 days old and active |
| [awesome-claude-skills](https://github.com/travisvn/awesome-claude-skills) | At 10 stars | The pull request must not be written or sent with AI |
| [awesome-agent-skills](https://github.com/VoltAgent/awesome-agent-skills) | After real use | Brand new skills are refused |
| [awesome-nodejs](https://github.com/sindresorhus/awesome-nodejs) | At 100 stars | One pull request per project |

`awesome-cli-apps` is archived, so skip it. Facts for the awesome-claude-code form, to put in your own words:

> check-report: has Claude open every link in a report it wrote and compare the quotes, numbers, dates and names with the page before handing it over. Uses plain code, no extra model or key.

## Day 7: what people broke

Fill in only real numbers. Skip the post if there is nothing to report.

> A week ago I shared a tool that checks whether cited pages really say what a report claims.
>
> People sent [N] reports it judged wrongly. The most useful one was [case]. All of them are now tests, and the results page shows what it still gets wrong:
> https://github.com/OthmaneBlial/web-task-agent/blob/main/evaluation/check/RESULTS.md

## Also worth showing

The [60-second tamper challenge](https://othmaneblial.github.io/web-task-agent/challenge.html) and `receipt verify` are good answers when someone asks how to keep a check from being edited later.

## Rules

- No paid, traded or fake stars. No automated posts. No copy-paste into unrelated threads.
- Do not name the author of any report you check without their agreement.
- Every number needs its source, its total and its limit beside it.
