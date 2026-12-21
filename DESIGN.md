# Dropdeck interface

The Discover page pairs a navy background with full-color game art. Keep the title, offer type, destination and deadline visible at a glance. Keep prices and account details one click away.

## Color and type

Use Inter for interface text and Anton for the oversized spotlight title. Both fonts ship with the site. The dashboard, companion and artwork use the same [blue and slate palette](https://coolors.co/palette/0466c8-0353a4-023e7d-002855-001845-001233-33415c-5c677d-7d8597-979dac).

- Use #001233 for the page, #001845 for panels and #002855 for raised controls.
- Use #0466C8 for primary actions with white labels, #0353A4 for hover and #023E7D for selected surfaces.
- Use #33415C and #5C677D for dividers and control outlines. Reserve #7D8597 for disabled items. Use #979DAC and lighter tints for supporting text.
- Pair ownership and status colors with icons and text. Keep original store marks and game covers in their own colors.

## Structure

- Feature active full games with deadlines. Use scenic artwork in the banner and keep cover logos away from the title. Keep store badges and expiry times readable at narrow widths.
- Use the same grid, list and details layout across shelves. Group memberships, always-free games and add-ons separately. Put advanced price and edition controls behind disclosure.
- Use the shared Select component for menus, including store overflow. Keep the native dialog focus trap, keyboard selection, Escape and visible focus. Let narrow store rows scroll sideways.

## Motion

The ten-second progress indicator drives the slideshow. Fade over 1.45 seconds and preload only the next image while visible. Pause off-screen, behind dialogs and in background tabs. Start paused when the visitor prefers reduced motion. The die uses Three.js vector transforms with SVG faces. Run its animation only on interaction.
