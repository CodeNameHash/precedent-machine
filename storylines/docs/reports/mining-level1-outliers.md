# Mining Level 1 — feature outlier report

Generated: 2026-07-09T04:56:18.362Z · corpus: 12 deals · outlier rule: |value − median| / MAD > 3.5 within cohort · stratum gate: n ≥ 20 else `insufficient_data` (never pooled).

## Cohort strata

| Dimension | Stratum | n | Status |
|---|---|---:|---|
| all | all | 12 | `insufficient_data` (advisory outliers computed, corpus-wide) |
| deal_structure | consent_solicitation | 1 | `insufficient_data` |
| deal_structure | one_step | 10 | `insufficient_data` |
| deal_structure | stock_for_stock | 1 | `insufficient_data` |
| era | 2013-2015 | 3 | `insufficient_data` |
| era | 2016-2018 | 1 | `insufficient_data` |
| era | 2019-2021 | 1 | `insufficient_data` |
| era | 2022-2024 | 3 | `insufficient_data` |
| era | 2025-present | 4 | `insufficient_data` |
| is_contested | false | 11 | `insufficient_data` |
| is_contested | true | 1 | `insufficient_data` |
| size_tercile | unknown | 12 | `insufficient_data` |
| target_industry | biopharma | 3 | `insufficient_data` |
| target_industry | consumer | 1 | `insufficient_data` |
| target_industry | financial_services | 1 | `insufficient_data` |
| target_industry | healthcare | 1 | `insufficient_data` |
| target_industry | industrials | 2 | `insufficient_data` |
| target_industry | real_estate | 2 | `insufficient_data` |
| target_industry | technology | 2 | `insufficient_data` |

## Outliers

| Deal | Feature | Value | Cohort (dimension=stratum, n) | Median | MAD | robust z | Label |
|---|---|---:|---|---:|---:|---:|---|
| Metsera, Inc. | board_meeting_count | 43 | all=all, n=12 | 12.50 | 3 | 10.17 | advisory (insufficient_data, n < 20) |
| Forest City Realty Trust, Inc. | special_committee_meeting_count | 21 | all=all, n=12 | 0 | 0 | 5.91 | advisory (insufficient_data, n < 20) |
| Envestnet, Inc. | nda_signed_count | 7 | all=all, n=12 | 1.50 | 1 | 5.50 | advisory (insufficient_data, n < 20) |
| Forest City Realty Trust, Inc. | board_meeting_count | 27 | all=all, n=12 | 12.50 | 3 | 4.83 | advisory (insufficient_data, n < 20) |
| Covance Inc. | board_meeting_count | 25 | all=all, n=12 | 12.50 | 3 | 4.17 | advisory (insufficient_data, n < 20) |

### Citations

- Metsera, Inc. · board_meeting_count: event(s) bc0339a6-1589-4dfc-b02c-6ef602304fcc, 0527c058-e313-4fa1-865b-a34d814db8ad, 1b5c46ed-d567-4181-b1cf-d82c21415ca3, ae421a69-6886-4763-9f0e-b6a1611f6ef7, 4ae64bb3-a0cc-4bd1-a134-44546fd733b1, efb11a2e-f561-4f03-bc89-7900a06ca64d, 9c2c974f-ac62-4daa-aabe-c8bd517a38da, aa5225ff-0604-4c5f-adea-195589a09a40, e4cde327-b219-4977-a89d-152bcfb0ee0f, 9cfeda37-3aab-4e6d-b42a-7e6c7f1bab0c, 6ae3b9d2-cc0a-47fd-96ab-f9bc58eada1a, c9c5baf2-c485-4219-a662-87a45c52e162, 387559e9-96c3-443e-ad57-3f4e0b111a35, 6c788f41-573c-4dd8-9202-031297065aee, f80ea489-f1ed-4195-bb5e-b18fb04a7c3a, ebc86fd5-cd3f-42f7-b5c4-99d26c1f189b, ceae3376-0223-4cf7-8d3d-68053f14705a, bc2452da-3849-44c3-89d3-9e1a1a6f6cd1, bb0c2c2b-fd79-4930-9221-8782159c10d7, e4c15779-6b8a-4309-ba6a-7b2488c6608f, 98e48bd8-80e2-4e7a-8eab-756a56263084, fd84830b-c0f8-461f-87b3-2902a6f995ad, a4433d5a-2172-4cf7-bc0a-777e4fc21941, 497338a7-998c-43dc-984d-17db5cfbc861, 80cf18e1-11f0-442a-9dc1-6a8cfe8781d9, 0eca9280-0a35-45db-baad-631c0d77f25e, fd48696c-314e-422a-a9f5-57d32fe3f009, 11e03dd0-06cd-4624-9027-293e7953c579, 45946442-14ae-40d6-bc2f-5b45ca9d941b, d484ccb6-5083-4ce7-9596-b07292f5c35b, b0307d81-ad4d-44ab-a355-023f8ee7459f, 910588c0-9051-43a4-8805-8a6541ddab94, a44829ce-aa99-4403-a21c-8fdc8237ecfc, fa31edaa-44f1-4611-b1b9-8ce70972960f, a385cc2e-239a-4682-9dc3-da0744ed7398, 8736f3f6-4139-45c5-8cea-fa9b4068cfbb, c8f5537d-0485-4f08-b71f-178bef5d6785, cd299f37-457d-438a-855e-0bc5cdc16e12, cf829196-b90d-4768-acfe-ea35d28068a1, c9e16a88-fbd3-4546-87d2-182243792579, 6e4a7466-aa06-4866-a207-59619c94972a, 940ca321-58c8-4e76-a92b-e1d9e6e6938e, d4d12e15-35b8-4ac1-9b22-5c4fd3aaff97
- Forest City Realty Trust, Inc. · special_committee_meeting_count: event(s) 035f0f29-6c7c-4f28-bcc1-e05e59bc5daa, 81d57abd-589a-4ede-93b1-3cb71e2ef324, 73d9d181-0720-4a95-bb2f-ab06529b117e, a5d111f7-e5db-487a-be32-f4af29bbd27c, b1605f44-3152-4a39-9db3-f37b0a75f33b, c3dcb0db-86db-43c9-94c6-8b5208e1586c, cf023920-ccf3-4bae-83b7-14fd0342b392, 6430592f-f2ca-48c2-b838-ec88b004f875, ae484545-6aa4-4769-89eb-20bf5f5db0a6, 55c744b2-41e7-473b-9f96-cef43502938e, 47473129-0539-49b3-bcf0-e7ae4be6c546, 0438bce5-9557-4415-9b12-96b2e4e0dcf8, 59c22620-e36d-4f77-bc5f-4074dda09c55, 2e904fc4-fdce-49f5-b6de-6423caa8c7a8, b68e1b11-240c-459f-bca7-d91184a2eba3, 9a7e95dd-b6b7-42fe-883d-d8b6d8f5fe61, 755d8208-82b9-47cb-8983-6c0cbd8f1d74, a01035cf-b22b-4adb-a3c3-c2a0ad3c8428, 675349c3-fb9f-4d6e-a896-47b1ad2c32a4, d51daaea-b850-44d1-8544-2dc2bae20fec, 708603c7-4660-4e2a-a819-6caed05b0511
- Envestnet, Inc. · nda_signed_count: event(s) 96983768-254e-4745-9601-0d9d1afd4c72, 364c17c4-5355-4fd6-a4e3-fdfc5734b91b, 08be3aaf-648f-4b01-afec-4b64a9605cfa, 28ebc6b4-e6c4-4ded-beae-674de3f217d4, 198f7179-bc62-45ce-b80e-ab5fe724a76a, b7534936-832f-409c-b948-7c98103aecac, 19d5baa3-9ad0-4400-af1c-a7cf64e71456
- Forest City Realty Trust, Inc. · board_meeting_count: event(s) fba4a3ae-01a9-4976-8482-dbc08e543568, e13a3079-7e91-472c-a2db-1d09266f24f4, c74741c3-b9f3-4bf7-9875-c16da69248ec, 0adb6b8e-da8f-4f6a-b5ca-fab40cf90360, 12c6980e-1ab9-4efb-8bd8-0f11c6eaea6f, d17ffda5-b03e-4a80-a690-f2352ac4ef4c, 3cf38218-bbca-442d-8ae6-8ecc41b28bef, 55dbc812-52cb-47c9-addf-7f9de8d3907e, 071033e6-8207-407e-a1eb-7a9d9b71a0b7, 16a547f9-a011-431c-bce6-54ae782b8dd5, 93de13e0-750b-4fb0-9a7a-573f53d25c4f, 2e23d013-1aa7-44bb-9ba3-8b08a87091c5, 6534195c-d747-41f3-8b0f-5df91a65091e, 50c5a1e4-8897-42a7-af8a-421944c40c71, 5537dff6-da5c-46d2-aaf3-163833bd40c1, 3d82ed6b-5e47-4993-a58e-23bfc8f2301f, c37436e3-56f3-4826-8b19-3cb0942f5211, 58bc9849-8d94-4830-a113-6362ae506e3e, 03714d6f-bcbf-48e4-8e1b-5a05c8b0180c, cbd7af04-a434-4d54-a1b7-2ba017394891, 7257dfa9-3dc2-469c-b0cd-16e795dc0ad4, db0bb752-c19a-4fff-90fd-03339ce647f9, 71e7368c-4c4a-4f79-b0dd-fc019de81c9d, 650ae6bf-2895-473a-a087-ace11567c198, ac08d055-423c-4b0a-b0aa-cf77096d4c88, 6932ea6d-d2b5-40b2-be7f-4947fb209e80, 45cbe877-6ebe-410a-a6c1-7035078c3703
- Covance Inc. · board_meeting_count: event(s) 9f16c1e7-1aec-45aa-9414-b374841927d9, fe631f8c-293d-451d-92f7-00193a1c1127, 1bfdaee3-ce42-44f6-b083-9619220ab398, d243a392-676e-433d-bbb0-d0c932c06d69, 87ce6631-3134-4b33-a7ee-0d54d89c567b, 208b5d3c-ce32-425d-a2ff-da50a4ccd297, 59bd4d59-6470-489a-b418-6cdb71643242, 5ed94a9a-d745-4ec4-86d9-57784a818eb1, ab42b859-c70e-4a2f-9040-21039280db4b, 07efcc1c-d42d-4fb1-9949-1e689f4457e7, 6171db08-ce3b-4ff5-ade6-54272536f87c, f11d30a3-5aad-4ed8-a765-91fd2c70fd7b, 3a244895-d032-4432-b269-d4f2b629625e, 26a3fd4b-53c7-45a0-b582-3f8961029483, 2550a0af-5300-4da1-9c32-cd079e244078, 04939e4e-bed7-411b-9aa6-81adecbaf4db, 789951e4-71e5-47cc-82a4-926178675629, cb47a039-50c5-4884-b93a-9afa73c34a4d, 730106c9-7e16-4470-90d4-3500b684246d, db18b48d-7bf5-47cb-9a19-3f7280c6b6c8, 6e85807e-1e1a-441a-9a6e-c8f5a0d338c5, 35cae0a3-3187-4d41-8a92-d18b339f0217, 0bf2635c-7e11-4cc1-8c05-8942ae8a8ea9, 8daac22c-cbf7-481a-80b1-caadd7a04d2e, 0573be45-8b6b-4d47-bae6-f5bf4a6d9a41
