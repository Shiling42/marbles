# Marbles on a kinetic network

An interactive three-dimensional room in which marbles stand on a chalk drawing of a kinetic network.
Every marble is a state; the red arrow marks the one transition whose rate is raised about twentyfold.
The two marbles at the ends of the arrow are coloured by how the probability of their states changes: amber at the
head, where it rises most, and blue at the tail, where it falls most.
The other nineteen are marbles of about 2000, each of a different kind: cat's eyes in five colourings, clear glass in
six tints, glass with bubbles, frosted glass, three pearl-coated balls, a laser-plated ball, dark blue glass with gold
flakes, and milky glass with coloured ribbons.

Page: https://shilingliang.com/nonlinear-response-marbles/

- drag to turn; right-drag, shift-drag or two fingers to pan;
- scroll or pinch to move in, and on through the room;
- W A S D or the arrow keys to walk, E and Q to rise and sink, shift to go faster;
- double-click or double-tap a spot to go there;
- 1 to 6, or the dots at the bottom of the page, to switch between six views; R returns to the first;
- M, or the small bars after the dots, to turn the music off and on.

The music is an original loop of 160 seconds written for this page: a simple tune on piano and music box over a
fingerpicked nylon guitar, with a guzheng, an erhu that seems to come from an old radio in another room, and a bangdi.
The guzheng, erhu and bangdi come from the free DSK Asian DreamZ SoundFont, the other instruments from GeneralUser GS
by S. Christian Collins. FluidSynth renders the parts, which are then slowed to 0.9 of their speed, so the pitch sits
between the keys; the mix adds reverb, tape wobble and afternoon cicadas. Browsers allow sound only
after a click or key press, so the music starts with the first one.

The network and its response are an exact calculation for a kinetic scheme of the kind studied in
R. Bao and S. Liang, *Predicting nonlinear response to strong perturbations in nonequilibrium kinetic schemes*,
[arXiv:2412.19602](https://arxiv.org/abs/2412.19602).
The room was built and lit in Blender. The sunlight on the floor, the shadows and the coloured light spots behind the
marbles were traced in advance and baked into the textures; the browser draws the marbles with three.js and lets the
sun reach each of them only where it comes through the windows.

Made with Claude (Anthropic), which wrote the scene, the baking scripts and this viewer, and composed and mixed the
music, under the authors' direction.
