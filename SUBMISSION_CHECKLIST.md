# ColorSnap submission checklist

The submission form accepts one project per email address and cannot be edited. Complete every open item and review the final links before submitting.

## Required deliverables

- [x] Smart contracts deployed and source-verified on Ethereum Sepolia; addresses and transaction evidence are in the [README](README.md).
- [x] Frontend code and gameplay documentation are in this repository.
- [x] The project name is **ColorSnap** and does not contain “Zama”.
- [x] The exact disclaimer appears in the app and both READMEs: **This project is not audited, endorsed or operated by Zama. Use at your own risk.**
- [ ] Publish the final frontend URL and test wallet and email sign-in on that origin.
- [ ] Test the two-player browser flow, a refresh while a KMS proof is pending, and touch controls on a phone.
- [ ] Record a three-minute pitch presented by a real person. Use neither generated video nor generated voice.
- [ ] Publish an X post introducing ColorSnap and link to the final game and repository.
- [ ] Confirm the form email matches the email used to request the API key.
- [ ] Review the final video, X post, frontend URL, repository, and email before the one-time submission.

## Gameplay evidence

- Classic: a zero-ETH wallet completed one sponsored win; Maylord and Olumide completed five verified wins each.
- Daily: both named players completed and claimed a verified win. Each has 70 leaderboard points from Classic and Daily.
- Challenge: six two-player matches resolved, alternating winners.
- Duel: six matches used public-mint test cUSD, confidential deposits, verified deposit and game results, and escrow settlement. Private balance decryption confirmed every payout.
- The production frontend builds, the Foundry suite passes, and `frontend/scripts/live-sepolia-play.mjs audit` checks the final on-chain campaign state.

## Judging notes

| Criterion | Evidence to show | Remaining check |
| --- | --- | --- |
| Gameplay and UX | One entry button, four modes, three-second reveal, sealed board until private decryption, callsigns and leaderboard | Watch a new player use the published site without coaching |
| Confidentiality | Encrypted patterns, arrangements, and duel stakes; public proof-verified result only | Show the contract state and private reveal side by side |
| Fairness | On-chain FHE randomness, participant-scoped decryption, KMS proof checks, alternating two-player winners | Explain that authorized players can automate their own answers |
| Functionality | Full Sepolia rounds and receipt links in the README | Repeat a browser round on the final public origin |
| Demo quality | Real-person three-minute walkthrough | Record and review the video |
| Code quality | Verified contracts, Forge tests, live test runner, ABI export, deployment check, and READMEs | Review the final repository state and browser warnings |

## Three-minute pitch outline

| Time | Show and say |
| --- | --- |
| 0:00–0:25 | Introduce ColorSnap and the private color-memory challenge. |
| 0:25–1:10 | Sign in, choose Classic, reveal the private pattern, arrange bottles, and finish a proof-verified round. |
| 1:10–1:45 | Show the Daily score and the Maylord/Olumide leaderboard. |
| 1:45–2:25 | Show a Challenge invite and a cUSD Duel deposit and settlement. |
| 2:25–2:50 | Show verified Sepolia code, explain encrypted state, on-chain randomness, and the public result proof. |
| 2:50–3:00 | State the project disclaimer and point viewers to the game and repository. |

## X post draft

> Meet ColorSnap: a confidential color-memory arcade on Ethereum Sepolia. Play Classic and Daily for a verified leaderboard, challenge a friend, or stake test cUSD in a private Duel. Patterns and guesses stay encrypted; proof-verified outcomes settle on-chain. Play: [final URL] · Code: [repository URL]

Replace both placeholders and publish the post from the intended X account.
