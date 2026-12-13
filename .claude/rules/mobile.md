# Mobile readiness (jerry-tools pages)

A page counts as mobile-ready only after a browser check at 375px and 320px width in every state it has:
logged out and with a mocked linked account, any bottom sheet or popover open and closed.

- No horizontal overflow (`document.documentElement.scrollWidth` equals the viewport width).
- Every control stays reachable while a bottom sheet is open. If the sheet covers a control, repeat it inside the sheet.
- Touch targets are at least 44x44 px under `@media (pointer:coarse)`, close buttons (×) included.

Why: the ship finder rework (v2) passed its UX reviews but still hid the "Alle / Schon gespielt / Neue Schiffe"
toggle under the phone sheet and shipped 30x28 px close buttons. Both only showed up in the linked-account state
with the sheet open.
