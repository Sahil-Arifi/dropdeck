# Dropdeck interface

The deployed Discover page pairs a near-black background with bright game art. Let the title, offer type, destination and deadline answer the first question in one glance. Keep prices and account details one click away.

## Color and type

Use Inter for interface text and Anton for the oversized spotlight title. Both fonts ship with the site. The existing background is #0D0E10, panels are #191A1E, primary text is #F7F7F8 and supporting text is #A4A5AE. Reserve #B1F75D for primary actions, the active navigation line and progress. Ownership uses a green check with text, so color alone never carries the meaning.

## Structure

- Feature active full games with deadlines. Use scenic artwork in the banner and keep cover logos away from the title. Keep store badges and expiry times readable at narrow widths.
- Use the same grid, list and details layout across shelves. Group memberships, always-free games and add-ons separately. Put advanced price and edition controls behind disclosure.
- Use the shared Select component for menus, including store overflow. Keep the native dialog focus trap, keyboard selection, Escape and visible focus. Let narrow store rows scroll sideways.

## Motion

The ten-second progress indicator drives the slideshow. Fade over 1.45 seconds and preload only the next image while visible. Pause off-screen, behind dialogs and in background tabs. Start paused when the visitor prefers reduced motion. The die uses Three.js vector transforms with SVG faces. Run its animation only on interaction.
