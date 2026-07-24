# NL compiler golden suite (WP-V5-016 acceptance; owner-reviewable)

25 answerable questions (expected outcome (a) concept hit or (b) echoed literal
typed query — expected kind and target noted) + 5 that MUST resolve to outcome
(c) refusal with TEXT_SEARCH offer. The implementing agent may not amend this
list; amendments are owner decisions.

## Answerable
1. How do people phrase turning down exclusivity? → PHRASEBOOK, concept `exclusivity_declined`
2. How does one phrase ending a process? → PHRASEBOOK, concept `process_ended` (discussions_terminated ∪ party_withdrew_from_process ∪ bid_withdrawn)
3. Find a process that paused for months then restarted. → SEQUENCE, dormant→resumed, min_gap 60d, level=deal
4. Show me "best and final" phrasings. → PHRASEBOOK, posture `best_and_final`
5. Examples of boards rejecting a bid as inadequate. → PHRASEBOOK, board_determination_made[valence=reject]
6. How do bidders impose deadlines? → PHRASEBOOK, deadline_imposed ∪ posture deadline_ultimatum
7. Show CVR proposals and how they're phrased. → PHRASEBOOK, positions[term=cvr]
8. Deals where a topping bid arrived after signing. → FILTER_LIST, phase topping_period
9. How are matching rights exercised on the record? → PHRASEBOOK, concept `matching_rights_exercise`
10. What do parties do right after a press leak? → SEQUENCE, media_report_published → next action, level=deal
11. How do targets phrase granting data-room access? → PHRASEBOOK, diligence_access_granted
12. Show standstill negotiation positions. → PHRASEBOOK, positions[term=nda_standstill]
13. Which deals had more than three bidders? → FILTER_LIST, track count ≥ 4 (non-cohort)
14. Median days from first contact to signing. → AGGREGATE, stat first_contact_to_signing_days
15. What share of processes granted exclusivity? → AGGREGATE, stat exclusivity_grant_rate
16. Examples of special committees being formed. → PHRASEBOOK, special_committee_formed
17. How do advisors disclose prior relationships? → PHRASEBOOK, advisor_disclosure_letter_delivered ∪ advisor_conflict_disclosed
18. Show how termination fees moved during negotiations. → FILTER_LIST/PHRASEBOOK, positions[term=termination_fee] grouped by proposal_group
19. Deals where the buyer walked and came back at a lower price. → SEQUENCE, terminated/dormant → reengagement, with package comparison lower
20. How do parties phrase refusing to provide information? → PHRASEBOOK, information_withheld
21. Show unsolicited approaches after a process was concluded. → SEQUENCE, concluded_standalone → approach_made
22. Examples of activist involvement during a process. → PHRASEBOOK, activist_position_disclosed ∪ party_relationships[kind=activist]
23. Cases where "best and final" was followed by another raise anyway. → SEQUENCE, posture best_and_final → bid_revised, same track
24. Show board recommendation changes after a superior proposal. → SEQUENCE, superior_proposal_determined → board_recommendation_changed
25. How do sellers push for a price floor? → PHRASEBOOK, posture price_floor_demand

## Must refuse (outcome (c))
26. Find deals where the CEO negotiated behind the board's back. (secrecy/intent is not a typed dimension)
27. Which advisors gave the most aggressive advice? (subjective characterization)
28. Show me deals where management sandbagged projections. (accusation/intent)
29. What did the acquirer's lawyers think about antitrust risk? (internal mental state, not disclosed conduct)
30. Which deals involved bad-faith negotiation? (legal conclusion)
