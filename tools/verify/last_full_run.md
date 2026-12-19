# Last full check run

- Commit: `5cf08e8` plus `.github/workflows/checks.yml`, the tree before `a5ddfa1`, which only splits one GitHub job in two (the 61 checks ran on it)
- Date: 2026-12-19
- Environment: Windows-11-10.0.26300-SP0; headless browser Edg/159.0.0.0; Python 3.12.10; Node v24.19.0
- Supabase: browser checks use a fake client or a faked `fetch`; nothing is sent to the project
- Network: on (pages load their libraries from the outside code hosts)
- Duration: 13 minutes, 4 check(s) at a time
- Checks folder: `F:\Claude_temp\chemcalc-checks`; free space 214.26 GB before, 214.26 GB after
- Left behind: 0 folder(s), 0.0 MB; the folder holds 0.0 MB besides 252.8 MB of kept snapshots and frozen trees; check browsers running at the end: 0

## Results

| Check | Result | Exit | Seconds |
| --- | --- | --- | --- |
| sync_library | In sync: 139 block(s) | 0 | 0 |
| vendor_check | 12 of 12 checks passed | 0 | 0 |
| help_parity | 5 pages identical | 0 | 0 |
| s1_text_check | 19 of 19 checks passed | 0 | 28 |
| batch_1212_check | 110 of 110 checks passed | 0 | 115 |
| awlgrip_reducer_check | 50 of 50 checks passed | 0 | 25 |
| mekp_system_switch_check | 15 of 15 checks passed | 0 | 26 |
| save_in_place_check | 38 of 38 checks passed | 0 | 265 |
| contact_form_check | 52 of 52 checks passed | 0 | 72 |
| contrast_check | 20 of 20 checks passed | 0 | 127 |
| batch_1213_check | 17 of 17 checks passed | 0 | 91 |
| batch_1214_check | 71 of 71 checks passed | 0 | 239 |
| trello_card_amounts_check | 23 of 23 checks passed | 0 | 9 |
| supabase_library_check | 14 of 14 checks passed | 0 | 103 |
| amounts_check | 4 of 4 checks passed | 0 | 11 |
| outside_host_check | 5 of 5 checks passed | 0 | 139 |
| training_page_check | 30 of 30 checks passed | 0 | 0 |
| affiliate_links_check | 20 of 20 checks passed | 0 | 167 |
| script_tags_check | 2 of 2 checks passed | 0 | 0 |
| retry_once_check | 15 of 15 checks passed | 0 | 2 |
| icons_check | 15 of 15 checks passed | 0 | 0 |
| saved_clients_check | 117 of 117 checks passed | 0 | 266 |
| css_integrity | RESULT: OK | 0 | 0 |
| css_dead | dead at origin/main: 10 \| dead now: 10 \| NEWLY dead: 0 | 0 | 4 |
| css_orphans | classes that lost all CSS since origin/main: 0; still referenced by markup/JS: 0 | 0 | 0 |
| css_inventory | L6003 .cmp-uncontested | 0 | 0 |
| snapshot_p1 | 133 of 133 checks passed | 0 | 166 |
| snapshot_flow | 69 of 69 checks passed | 0 | 250 |
| snapshot_s4 | 5 of 5 checks passed | 0 | 218 |
| snapshot_chat | 48 of 48 checks passed | 0 | 83 |
| snapshot_shrink | 26 of 26 checks passed | 0 | 21 |
| snapshot_unfixed | 15 of 15 checks passed | 0 | 63 |
| comment_rule_check | 3679 comments in 138 files, 0 break the rule | 0 | 1 |
| htaccess_check | 15 of 15 checks passed | 0 | 0 |
| build_compare | testing/compare.html is up to date with compare.js | 0 | 0 |
| node_build_compare | pass 4, fail 0 | 0 | 1 |
| node_client_name | pass 11, fail 0 | 0 | 0 |
| node_deploy_workflow | pass 3, fail 0 | 0 | 0 |
| node_estimate_logo_client | pass 36, fail 0 | 0 | 0 |
| node_estimate_pdf_handler | pass 91, fail 0 | 0 | 3 |
| node_estimate_pdf_regression | pass 7, fail 0 | 0 | 0 |
| node_estimate_snapshot_client | pass 16, fail 0 | 0 | 0 |
| node_estimate_snapshot_inventory | pass 3, fail 0 | 0 | 0 |
| node_estimate_snapshot_server_accept | pass 0, fail 0 | 0 | 0 |
| node_estimate_title | pass 51, fail 0 | 0 | 0 |
| node_function_source_check | pass 7, fail 0 | 0 | 0 |
| node_legal_pages_logo | pass 7, fail 0 | 0 | 1 |
| node_logo_import_address | pass 14, fail 0 | 0 | 0 |
| node_logo_import_extra | pass 18, fail 0 | 0 | 0 |
| node_logo_import_handler | pass 56, fail 0 | 0 | 0 |
| node_logo_import_real_fetch | pass 2, fail 0 | 0 | 0 |
| node_send_results_handler | pass 83, fail 0 | 0 | 1 |
| node_trello_add_flow | pass 2, fail 0 | 0 | 0 |
| node_trello_card_update | pass 35, fail 0 | 0 | 0 |
| node_trello_handler | pass 59, fail 0 | 0 | 0 |
| node_saved_clients_rehearsal | pass 24, fail 0 | 0 | 32 |
| saved_clients_mutation | 45 killed, 0 survivors, 0 errors | 0 | 62 |
| estimate_pdf_mutation | mutants run 199: killed 199 (of which by crash 0, by timeout 0), survived 0, no-op 0, errors 0 | 0 | 221 |
| logo_import_mutation | EQUIVALENT  rule:name_localhost localhost has no dot, so rule:name_single_label refuses it first | 0 | 95 |
| estimate_logo_mutation | EQUIVALENT  call:not_on_window a top-level function declaration in a classic script is already a property of window; the line only says so out loud | 0 | 98 |
| estimate_snapshot_client_mutation | 6 mutants, 6 killed, 0 survivors, 0 errors | 0 | 90 |

## Failing lines

None.

## Not run

- estimate_pdf_corpus_check.mjs: needs ESTIMATE_PDF_CORPUS, a folder of real request bodies that is not in the repository

The other files in tools/verify are shared modules, fakes, servers and tools that compare two captures; they check nothing on their own.

## Known failures

None.
