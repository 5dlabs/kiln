# Effect UI references — Magnific setup

Project: Effect UI references
folderReference: 458c73d3-5fd5-4c14-abfb-e10074e38ee0
useCase: design

Library product: Effect-UI
numeric id: 2487586
identifier: BudOaoQRmD
type: product (productType: desktop app UI)
webUrl: https://www.magnific.com/app/library/elements/2487586

## Uploaded creations

| file                                           | shows                                                                                                                            | creation id |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| effect-ui-full-desktop-dark-working.png        | Official dark full desktop: sidebar, working thread, 4 subagents, composer, right panel                                          | ksD26du16B  |
| effect-ui-full-chat-thread-dark.png            | Official dark chat thread: sidebar, finished assistant markdown, changed-files tree, composer (phone cropped out of README hero) | 8aNlrRFIrU  |
| effect-ui-sidebar-thread-list-dark.png         | Official dark sidebar / thread list with Approval badge                                                                          | tCiSj27mZJ  |
| effect-ui-composer-dark.png                    | Official dark composer: placeholder, attach, model, mic, send                                                                    | SytTnavUb8  |
| effect-ui-work-group-subagents-dark.png        | Official dark TimelineWorkGroupRows: Worked for 20s, 4 subagents, waiting line                                                   | s7oWAmHl8e  |
| effect-ui-assistant-and-changed-files-dark.png | Official dark assistant text, work log, ChangedFilesTree                                                                         | If6gxZotvE  |
| effect-ui-pending-approval-desktop.png         | Published light desktop window with TimelinePendingApprovalRow and Approval badge                                                | KLMZNXgkqp  |
| effect-ui-pending-approval-row.png             | Tight crop of Waiting for approval / Decline / Approve / More                                                                    | CqGyUc7EEy  |
| effect-ui-diff-and-changed-files.png           | Published light window: changed-files tree + latest-turn diff panel                                                              | gOI0zaeSXO  |
| effect-ui-composer-new-thread.png              | Published light new-thread composer with skill chip                                                                              | VXU5QyJMMU  |

Library uses the first six cover images: ksD26du16B, 8aNlrRFIrU, tCiSj27mZJ, SytTnavUb8, s7oWAmHl8e, KLMZNXgkqp.

## images_generate reuse

```json
{
  "prompt": "<mockup request>, same UI style as @Effect-UI",
  "aspectRatio": "16:9",
  "folderReference": "458c73d3-5fd5-4c14-abfb-e10074e38ee0",
  "references": [
    { "type": "product", "identifier": "2487586" },
    { "type": "image", "identifier": "ksD26du16B" }
  ]
}
```

Add more `{type: "image", identifier: "<creation id>"}` entries (max 12 refs total) for the specific components needed (approval, diff, composer, etc.). Always pass folderReference once a target is chosen.

## Test generation

- id: If6gx81tvE
- name: Effect UI test mockup — chat timeline with tool group and approval
- webUrl: https://www.magnific.com/app/creation/If6gx81tvE
- local: /workspace/effect-ui-shots/test-mockup.png
- model: Google Nano Banana 2.1, 1k, 16:9, 50 credits
- created: 2026-11-13 3:24 PM MST (America/Cambridge_Bay)
