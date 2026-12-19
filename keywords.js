// Switter keyword pool | English edition | 20 categories, 3,600 distinct prompts.
// Only one keyword is sampled. A hyphenated compound is a single entry.
// Keep the existing selection, cooldown, language and lore settings in index.js.

const words = text => [...new Set(text.trim().split(/\s+/).filter(Boolean))];

export const KEYWORD_POOLS = {
    // morning (196)
    morning: words(`
        awakening alarm drowsiness oversleeping snooze duvet pillow bed dream nightmare
        catnap pillow-fort stretching yawn sleepwalking bedside bedroom curtains window sunbeam
        daybreak mist dew frost chill birdsong breeze ventilation sunrise washbasin
        brushing toothbrush toothpaste towel mirror comb shaving cleanser soap puffiness
        dark-circles bedhead bangs hairstyling blowdryer straightener scrunchie eyelids voice breakfast
        fasting toast cereal milk eggs fruit juice yogurt hydration wardrobe
        socks shoes overcoat schoolbag uniform shirt bag pocket button commute
        school-run tardiness homeroom appointment departure timetable supplies punctuality greetings doorstep
        elevator stairs keys wallet earbuds bus-stop first-train rush-hour crosswalk forecast
        calendar schedule early-bird ringtone warmup stroll jogging flexibility sleepy-oracle refreshment
        sleep-talking glare water dawn blindfold creases headlines reveille fog rooster
        crowing nestling chimney weathervane sundial hayloft east caffeine kettle steam
        pancakes marmalade porridge grapefruit yolk croissant griddle maple bagel toaster
        bugle cowlick cuckoo scarecrow eggshell toothpaste-volcano slippers sundew photosynthesis hibernation
        resurrection hatchling bagpipes sunspot hourglass reincarnation vampire whistle tooth-fairy tumbleweed
        espresso sundress percolator stubble jetlag poltergeist eclipse pajama-party snooze-button wake-up-call
        alarm-goblin mistletoe teabag chant blinds dust-bunny pajamas sparrow sunburn lark
        basking jack-in-the-box bathmat bacon sandman newspaper seedling daffodil ladybug sprout
        daylight-saving foghorn sleep-in sentient-toaster sunflower breadcrumb muesli rattlesnake egg-timer cloudberry
        quiche dreamcatcher trapdoor tea-leaves toothache nest-egg
    `),

    // afternoon (198)
    afternoon: words(`
        lunch lunchtime menu cafeteria lunchbox sluggishness daylight sunshine vacancy queue
        waiting recess break transit downtime gap rendezvous outing errand leisure
        outdoors clouds shade sunlight shadow thermostat fan heater humidity dryness
        desk chair posture waist shoulder neck wrist eyestrain concentration sleepiness
        stationery notebook memo sticky-note drawer charger cable flask tumbler paper-cup
        snack dessert crackers gummies candy chocolate smoothie soda ice-cream bakery
        contact phone voicemail text confirmation reply email announcement rescheduling cancellation
        meeting conference presentation deadline preparation practice training task progress unpaid-intern
        bank post-office hospital pharmacy convenience-store street construction shop market parcel
        tracking delivery noise nap windowsill promenade playground noon boredom idleness
        bustle crowd reflection sunshower commotion breather halo pastime siesta heatwave
        mirage pigeon parasol picnic sprinkler sidewalk lemonade chalkboard vending-machine escalator
        turnstile clipboard stampede doughnut chalk hotdog intermission beanbag photocopier rubber-band
        fountain-pen stopwatch frisbee bumblebee dragonfly carousel pothole lawnmower roadworks megaphone
        mascot bouncy-castle skywriting meteorite trampoline seesaw tumble-dryer paperweight traffic-cone jackhammer
        origami helium spatula high-noon siren pendulum heatstroke paper-airplane midday slushie
        haystack pinwheel gummy-bear windshield grasshopper sandpit lemon-squeezer fire-hydrant icebox matinee
        lunchroom kite sunroof spaghetti-tornado daisy icepack psychic-pigeon sunstroke trombone speed-bump
        dust-devil albatross coconut sunscreen puddle sundae shoeshine wheelbarrow spigot crayon
        pompom hopscotch windmill sandbag pink-slip mannequin yo-yo haddock
    `),

    // evening (195)
    evening: words(`
        clock-out dismissal homecoming return dusk sunset afterglow streetlight twilight dinner
        supper cooking groceries dining takeout refrigerator table side-dish dishwashing basket
        supermarket clearance receipt checkout packaging tote ingredients leftovers freezer shower
        bath soak shampoo hairdryer skincare loungewear bed-socks sofa living-room floor
        throw lamp lighting candle diffuser window-frame drapes chores laundry clothesline
        ironing cleaning trash recycling tidying dust extractor walk exercise gym
        skyline park corner-store night-market alley curfew movie drama comedy music
        reading gaming video comics radio playlist family friends plans gathering
        banquet drinks beer wine appetizer tea tomorrow preparations journal closing
        nostalgia rest weekend unboxing nightfall gloaming vesper feast lamplight tablecloth
        warmth moonrise sundown cricket stillness serenade simmer stew saucepan dishwasher
        colander oven-mitt trivet potholder casserole apron embers hearth bathrobe recliner
        doormat porch moth firefly bats disco glitter silhouette curtain-call encore
        fireworks lantern firepit barbecue chandelier fondue garlic-bread werewolf coffin turnip
        accordion cabaret cauldron seance cheese-grater gargoyle mothball lava-lamp puppet lighthouse
        twilight-zone lanternfish masquerade footlights bath-bomb saloon potluck lullaby chimney-sweep takeaway
        marshmallow kettle-corn tongs ghost-banquet sundowner drive-in long-shadow cider cobweb curtain-raiser
        waltz fireflies fog-machine mantelpiece sparkler bonfire campfire aftertaste mulled-wine cloakroom
        jukebox puppet-show moonshine nightingale candelabra cocktail napkin firecracker dinnerbell mousetrap
        drawbridge streetcar doorman nightshade pierogi
    `),

    // late_night (185)
    late_night: words(`
        midnight after-hours witching-hour insomnia all-nighter bedtime mattress fatigue restlessness blankets
        midnight-snack ramen hunger fridge thirst munchies delivery-app silence quiet ticking
        wind rain plumbing footsteps humming buzzing moon stars firmament streetlamp
        lights darkness night-air drizzle embarrassment recollection album history snapshot oldies
        letter contacts archive daydream dilemma fantasy imagination regret resolve arithmetic
        timelessness longing search browsing autoplay midnight-council comments feed notifications message
        shopping cart brightness dark-mode battery headphones headboard ceiling nightlight nightwalk
        last-train diner zombie-shift nightshift patrol blackout solitude dreambook paralysis mosquito
        heat-pad temperature quilt monologue predawn haze meteor moonbow nocturnality sleep-mask
        night-fog dream-journal broadcast half-light phosphorescence afterimage static moonbeam stargazing constellation
        comet satellite orbit stardust creaking attic floorboard phantom apparition haunting
        goosebumps shadowplay candlewick wormhole black-hole limbo doppelganger cryptid ectoplasm telepathy
        time-loop Roswell afterlife sock-puppet tinfoil raccoon gremlin bedbug banshee ukulele
        lasagna abduction mothman deja-vu nightcap weeping-willow skeleton aquarium alien midnight-oil
        quicksand sleep-talker goblin night-owl blanket-fort creak doorbell mothership sleepover pantheon
        meteor-shower horror tangerine zero-gravity moonwalk ouija phantom-limb sleep-debt starlight midnight-blue
        troll incognito bat-signal liminal gobbledygook blacklight goblin-hour will-o-the-wisp chupacabra specter
        bogeyman UFO clairvoyance faerie moonquake moonstone moonbase lunar-rover bathtub jack-o-lantern
        semaphore witchcraft cryptozoology interstellar singularity
    `),

    // daily (190)
    daily: words(`
        routine ritual habit custom plan readiness beginning ending order promise
        delay movement excursion hassle checklist favor business relaxation organization loss
        discovery breakdown repair replacement storage instructions manual mistake mix-up oversight
        forgetfulness typo slip-up detour setback change surprise time date weekday
        anniversary birthday holiday workday vacation home room lodging neighborhood building
        entrance hallway staircase doorknob light wall threshold shelf belongings emotional-baggage
        object garbage box wrapping mail envelope choice decision concern comparison
        difference standards ranking recommendation review judgment luck coincidence superstition timing
        exception parallel-parking tiny-apocalypse novelty familiarity jackpot waste thrift sellout find
        hesitation spontaneity whim distraction procrastination fuss news delight inconvenience adaptation
        knack convenience ownership exchange lint dent stain spill scratch leak
        squeak smudge sock-dimension crumbs loophole shortcut password expiration spare-key backup
        pocketful mismatch oddity tiebreaker coin-toss hiccup domino whirlwind mishap placebo
        plot-twist paradox lost-and-found boomerang sidekick alibi ransom hiccups decoy sabotage
        fortune-cookie scam prank miracle chaos bottleneck quirk glitch freebie hunch
        itch backlog hail-mary windfall fluke accident malfunction misprint copycat logjam
        magic-trick flat-tire double-take prophetic-cookie chain-reaction blind-spot misunderstanding tradeoff prankster counterfeit
        lucky-penny raffle tumble vacuum thermodynamics traffic-jam static-cling jinx antidote macaroni
        ransom-note pinball shoebox paper-cut lost-property sinkhole domino-effect hamster-wheel banana-peel side-quest
    `),

    // objects (180)
    objects: words(`
        coin key keychain umbrella handkerchief tissue wipes satchel pouch necklace
        ring bracelet earrings watch glasses sunglasses hat gloves wristband clippers
        hairband hairpin lip-balm perfume hand-cream lotion razor pen pencil sharpener
        eraser notepad bookmark sticker tape scissors ruler paper postcard business-card
        pass ID ticket stamp cup mug plate bowl spoon fork
        knife corkscrew bottle blanket cushion mat curtain pillowcase hanger clothespin
        padlock string ribbon needle thread fabric scrap screw nail flashlight
        match lighter lightbulb invisible-spoon toolbox first-aid bandage doll toy frame
        photo paper-bag crate cursed-teapot souvenir antique magnifier music-box seal piggy-bank
        thermos picnic-mat teacup teapot paperclip thumbtack cork jar paper-doll sachet
        dice compact tape-measure quill kaleidoscope marionette metronome periscope snow-globe monocle
        doorstop plunger spork thimble shoelace toothpick turntable eggbeater whisk rolling-pin
        abacus kazoo magnet tuning-fork rubber-duck bubble-wrap disco-ball back-scratcher telescope typewriter
        gramophone anvil gyroscope geode pinata parachute bellows gong tuba bell-bottoms
        cheese-wheel plumb-line boombox spyglass seismograph stapler gavel branding-iron bell brass-knuckles
        earplugs compass measuring-cup fire-extinguisher pogo-stick bubble-wand cape pincushion skeleton-key stirrup
        weatherglass water-pistol flyswatter nutcracker door-knocker rubber-chicken dishrag catapult bath-plug hula-hoop
        whoopee-cushion squeaky-toy coathanger shovel traffic-light binoculars slingshot corkboard ladle crowbar
    `),

    // appearance (188)
    appearance: words(`
        hair fringe nape curls straightening hairstyle dye haircut hairclip headband
        eyebrows pupils lashes gaze lips dimples freckles mole scar complexion
        hand nails fingers palm knuckles feet ankle elbow shoulders back
        expression smile laughter frown stare impression blush eye-bags swelling T-shirt
        trousers jeans skirt jacket coat cloak hoodie sweater sportswear robe
        tunic suit overalls jersey sneakers loafers boots sandals laces insole
        heel zipper sleeve collar hem textile wrinkle pilling palette outfit
        closet size fit trend fashion accessories jewelry scent makeup build
        height stride accent photogenic parting flyaways braids palmistry flush snaggletooth
        fangs jawline profile wrinkles fuzz gray-hair suspenders scarf shawl vest
        belt lace embroidery plaid stripes bob locks sideburns mustache unibrow
        ponytail mullet bun eyepatch cravat ruff tiara crown tuxedo tutu
        corset kimono disguise wig sequins feathers scales horns whiskers tentacles
        camouflage pompadour bowtie cufflinks tassels goatee face-paint polka-dots armor top-hat
        kneecaps stilts false-eyelashes platform-shoes lederhosen feather-boa epaulet baldness pigtails muttonchops
        calico paisley houndstooth invisible-hat polka-dot fascinator hairnet comb-over kilt turtleneck
        raincoat snorkel mittens tinsel earmuffs beak antenna lobster-claw tusk headpiece
        topknot capelet tailcoat clown-nose toupee petticoat snakebite beauty-mark bunny-ears trident
        gallop stiletto tap-shoes bald-cap codpiece toga tabard hairpiece
    `),

    // food (183)
    food: words(`
        meal emptiness fullness appetite fussiness taste bite bread cheese butter
        jam honey apple strawberry grape orange peach banana cherry watermelon
        lemon vegetables potato yam tomato onion carrot mushroom garlic beans
        salad meat steak burger pizza sandwich fries soup pasta noodles
        fish dumpling rice broth pickles seaweed tteokbokki chicken tempura kimchi
        jelly pudding cake donut cookie waffle coffee milkshake ice cocoa
        cream salt sugar pepper spice sauce seasoning heat sweetness bitterness
        sourness recipe expiry restaurant nuts almond walnut chestnut corn pumpkin
        cucumber raspberry blueberry plum pomegranate fig mango omelet tart sorbet
        caramel mint cinnamon vanilla vinegar olive fizz umami astringency nuttiness
        crunch ripening fermentation wasabi anchovy durian truffle licorice molasses mustard
        custard radish horseradish pretzel tofu basil souffle caviar sardine curry
        popcorn jellybean gherkin rhubarb jellyfish oyster edamame apricot guacamole boba
        artichoke gingerbread marzipan sprinkles nougat fondant squid-ink dragonfruit eggplant soy-sauce
        kumquat absinthe borscht pickle gravy broccoli tapioca black-pepper beetroot cabbage
        hot-sauce saffron pumpernickel butterscotch bubblegum meringue okra mayonnaise bouillon pesto
        parfait sea-urchin dandelion sasquatch bubble-tea snow-cone clementine taffy lollipop mooncake
        crouton eggnog macaroon bologna baguette beignet miso black-pudding peppercorn gummy-worm
        candied-violet marmite cheesecake
    `),

    // places (176)
    places: words(`
        house lounge kitchen bathroom balcony warehouse basement rooftop corridor lift
        exit backdoor gate corner seat cafe bookstore florist store mall
        studio school classroom field library auditorium laboratory dormitory office breakroom
        station airport terminal liminal-space gas-station plaza fountain bench trail court
        garden theater cinema stage gallery museum exhibition fairground stadium pool
        arena shore riverside lake mountain forest meadow hill cliff cave
        valley hometown nowhere haunt meeting-point hideout crossroads dead-end turn border
        village city countryside harbor bridge tunnel ruins cabin shelter inn
        greenhouse terrace antique-shop zoo bathhouse lookout underpass arcade revolving-door fire-exit
        porthole pavilion well orchard ranch breakwater landmark observatory conservatory maze
        laundromat circus planetarium catacombs vault bunker treehouse silo quarry cemetery
        kiosk funhouse boardwalk hideaway grotto peninsula airlock tollbooth belfry dovecote
        crypt pantry sandbox throne moat dungeon scrapyard speakeasy colosseum labyrinth
        igloo birdhouse embassy backstage driveway outhouse minefield ice-rink opera-house courtroom
        fossil-bed funfair airfield dome vineyard beehive fallout-shelter superstore kennel chapel
        casino power-plant mortuary hangar fortress dollhouse clocktower penthouse roundhouse mausoleum
        oasis bathysphere courthouse roundabout water-tower breadbox tollgate bus-shelter tar-pit graveyard
        echo-chamber glasshouse bowling-alley gift-shop wind-tunnel aviary
    `),

    // travel (175)
    travel: words(`
        arrival voyage drive commuting journey road direction map route destination
        distance bus subway train taxi car bicycle motorcycle plane boat
        carriage platform parking rest-stop hostel motel traffic signal lane highway
        pavement sign navigation wandering transfer aisle passenger front-seat backseat reservation
        line booking boarding luggage suitcase passport fare keepsake photograph present
        expenses itinerary lateness ETA seasickness exhaustion sea island abroad sightseeing
        panorama planning companion stranger encounter street-food adventure signpost drifting layover
        anchorage ferry gondola balloon pier checkpoint toll trunk port nomad
        homelessness camping endpoint roaming expedition stowaway hitchhiker unicycle airship submarine
        chariot rickshaw sled sidecar jetpack shipwreck hitchhiking funicular hovercraft zeppelin
        wagon glider rollerblades caravan tandem spaceship teleportation time-machine sledding lifeboat
        contraband customs cul-de-sac whirlpool latitude equator time-zone turbulence tailwind gridlock
        odometer layby monorail handcart blimp canoe catamaran tricycle quadricycle tugboat
        hearse oar anchor mast passport-control surfboard snowboard crosswind suspension-bridge zipline
        magic-carpet teleporter raft ship-in-a-bottle Segway gondolier castaway headwind backpack backpacking
        wanderlust compass-rose round-trip contrail autopilot expressway scooter horsecar flying-saucer trebuchet
        tramp-steamer pedal-boat hydrofoil moving-walkway bobsled one-way jetstream hang-glider ghost-train camel
        trailer locomotive spacesuit pedal-car dirigible
    `),

    // nature (165)
    nature: words(`
        sky star downpour snow sleet hail gale typhoon thunder lightning
        rainbow weather spring summer autumn winter equinox monsoon cold-snap solstice
        season flower petal pollen leaf foliage mulch grass lawn moss
        tree root branch seed vine thorn ocean wave sand beach
        shell brine river pond waterfall boulder rock gravel soil mud
        air smell rustle rainfall stream chirping moonlight horizon cloudbreak path
        flowerbed riverbank ripple hay petrichor aurora lunar-eclipse solar-eclipse full-moon crescent
        current tide ebb sea-mist sea-breeze hoarfrost icicle snowflake blizzard vortex
        volcano hot-spring geyser desert prairie wetland reed bamboo willow rose
        lotus avalanche landslide permafrost limestone magnetism lava basalt quartz ball-lightning
        waterspout glacier iceberg crater tsunami fossil bog fungus lichen driftwood
        mangrove cactus thunderhead bramble Venus-flytrap baobab sequoia quicklime stalactite salt-flat
        monolith supernova dragon-breath stalagmite sandstorm fish-rain sandstone marsh canyon pinecone
        thundercloud riverbed dunes seafoam swamp loam lavender acorn tidepool plateau
        toadstool obsidian flint sediment archipelago nebula lenticular-cloud sun-dog quasar asteroid
        pulsar magnetosphere tidal-wave crop-circle frostbite lightning-rod loch peat fern dust-storm
        evergreen kelp sulfur thunderstorm hailstone
    `),

    // animals (186)
    animals: words(`
        cat dog puppy bird rabbit hamster squirrel horse cow sheep
        goat pig chick duck goose crow magpie eagle hawk owl
        swallow swan gull parrot penguin peacock raven fox wolf bear
        deer boar otter hedgehog weasel bat lion tiger leopard elephant
        giraffe zebra monkey panda kangaroo goldfish carp shark whale dolphin
        octopus crab shrimp snake lizard turtle frog toad snail worm
        spider ant butterfly bee fly cicada caterpillar tracks fur tail
        wing claw howl prey nest egg pet stray leash kibble
        treat vet sitter shedding alpaca llama meerkat cheetah hyena rhinoceros
        hippo sea-lion badger chameleon iguana salamander starfish seahorse coral squid
        crayfish scorpion mantis beetle scarab migration molting ecosystem wildlife axolotl
        platypus narwhal capybara pangolin wombat quokka okapi aardvark sloth blobfish
        tardigrade hagfish lamprey nautilus pufferfish anglerfish anemone mantis-shrimp nudibranch cassowary
        shoebill dodo kiwi puffin woodpecker flamingo pelican kookaburra toucan possum
        porcupine tapir ferret armadillo cuttlefish lemur barnacle echidna mongoose dung-beetle
        ostrich lemming walrus hermit-crab earwig mollusk boa hyrax manatee chinchilla
        muskox weevil gecko stingray earthworm red-panda seagull lobster batfish orca
        swordfish disco-worm anteater aye-aye wallaby sea-cucumber opossum sandworm stick-insect electric-eel
        blue-whale sea-slug sea-monkey fruit-bat luna-moth mudskipper
    `),

    // senses (175)
    senses: words(`
        color sparkle transparency blur clarity contrast red blue green yellow
        purple pink black white gray gold fragrance floral aroma smoke
        sound whisper resonance echo vibration beat rhythm melody pitch treble
        bass breath heartbeat texture cold softness roughness slipperiness stickiness sting
        pressure weight balance speed width shape grain elasticity tension headache
        soreness dizziness sneeze stamina health cough sniffles fever chills sweat
        numbness inhalation sigh pulse stretch gait gesture glance twitch reflex
        reverberation afterheat feverishness shiver tingling pins-and-needles stiffness tickle heaviness coziness
        dampness moisture fluffiness coolness pounding breathing murmur sob tremor illusion
        hallucination hue chiaroscuro timbre synesthesia vertigo brain-freeze shudder crackle squeal
        pop rasp tingle buzz prickles cramp gooseflesh ticklishness tinnitus ringing
        iridescence ultraviolet neon fluorescent velvet sandpaper glass-rain squish slime rattle
        clink slurp hush metallic sizzle whiff phantom-pain pressure-point motion-sickness stage-fright
        static-electricity squelch squint double-vision spiciness fizzing twang rumble rustling croak
        silent-scream din roar gurgle splash whoosh clang scratching whirr chime
        snap flutter whoop squawk clatter clangor boom swish hiss thud
        thump echolocation dolphin-song plop boing gargle snort burp tickling tongue-twister
        tick-tock whiplash brain-fog white-noise thumbprint
    `),

    // relationship (182)
    relationship: words(`
        friend sibling sister parents neighbor colleague senior junior classmate lover
        crush first-love ex flirtation matchmaking confession reunion breakup greeting call
        salutation goodbye invitation visit conversation joke compliment secret rumor gossip
        blunder confusion trust doubt consideration etiquette tact interest attraction jealousy
        rivalry reconciliation argument apology forgiveness concession compromise stubbornness meddling intimacy
        loyalty gift help comfort encouragement advice patience group-photo nickname endearment
        name title catchphrase preferences similarity resemblance first-impression absence acquaintance bestie
        rival partner roommate teammate missed-call blocking ghosting group-chat privacy follower
        introduction connection admiration respect attachment awkwardness estrangement disappointment hurt favoritism
        allegiance prejudice pen-pal handshake hug handholding eye-contact courtship teasing playfulness
        closeness bond kinship belonging camaraderie dependence independence goodwill nemesis accomplice
        understudy impersonator confidant witness matchmaker wingman namesake double truce betrayal
        pact alliance secret-admirer plus-one third-wheel soulmate frenemy groupie godparent muse
        standoff taboo dare bet duel heckler scapegoat chaperone shenanigans grudge
        fan-club rumor-mill squabble secret-handshake feud bickering prank-war bromance archrival second-chance
        fan-mail comrade secret-twin mentor banter flattery partner-in-crime peace-offering promise-ring letterbox
        banishment houseguest twin peacemaker guardian eavesdropping backstabber mediator ambush blood-brother
        diplomatic-immunity mortal-enemy double-agent secret-society blood-oath witness-protection hostage fake-name evil-twin codeword
        trial-by-combat eavesdropper
    `),

    // memories (175)
    memories: words(`
        memory past childhood youth schooldays debut firsts yesteryear locker graduation
        enrollment festival move travel diary doodle record trace memento heirloom
        playmate teacher friendship lie pride success failure challenge surrender resolution
        book clothing treasure face scenery place flavor farewell amnesia flashback
        reminiscence self-portrait future roots growth years former-name origin turning-point catalyst
        proof legacy time-capsule ambition relic artifact collection sketchbook growing-pains oblivion
        fragment distortion unfinished-business vow folklore prime rewind rerun blooper outtake
        filmstrip Polaroid cassette mixtape VHS yearbook ticket-stub autograph handwriting fingerprint
        scrapbook tracing flashbulb timewarp anachronism premonition prophecy retcon prequel sequel
        cliffhanger amulet ghost palimpsest sepia memorial epitaph time-travel memory-lane lost-tooth
        nursery-rhyme old-school chalk-dust grandma grandpa home-video hand-me-down handprint old-photo photobooth
        childhood-home trophy treasure-map first-day report-card medal growth-chart piggyback bedtime-story secret-base
        teddy-bear birthday-cake wish prom initials firework schoolbell finger-paint family-tree forgotten-promise
        faded-ink old-friend gum old-habit vintage negatives keyhole first-kiss photo-album class-photo
        letter-opener baby-teeth rocking-horse rocking-chair chalk-outline old-fashioned wind-up memory-gap bottle-cap family-secret
        blind-date photo-frame memory-thief cover-up afterthought outgrown return-address memory-lapse rhyme prehistory
        yesterday memory-palace rewinding lost-world photobomb ghost-bus dinosaur baby-book time-traveler skeletons
        retelling old-map trilobite mammoth pocket-watch
    `),

    // hobby (176)
    hobby: words(`
        hobby talent rehearsal skill aptitude beginner novel poetry webtoon magazine
        essay genre song instrument guitar piano drums violin composition performance
        concert film animation documentary actor director scene dialogue game boardgame
        cards puzzle quiz chess lootbox release high-score drawing sketch paint
        photography camera editing retouching baking tasting walking running swimming cycling
        hiking fishing yoga soccer basketball baseball rugby tennis badminton boxing
        horseback-riding skating merchandise figurine crafts knitting sewing gardening houseplant decor
        calligraphy woodworking pottery sculpture beadwork floristry watercolor printmaking oil-painting lettering
        choir whistling ocarina harmonica dancing ballet archery fencing bowling billiards
        surfing skiing birdwatching pickled-brain jigsaw magic riddle taxidermy ventriloquism juggling
        yodeling puppetry lockpicking escapology cosplay beatboxing mime geocaching parkour unicycling
        whittling forgery kites karaoke bonsai terrarium diorama miniature ceramics banjo
        tambourine sandcastle mud-wrestling skydiving snowboarding falconry metal-detecting birding model-train geocache
        tap-dance marbles curling darts scuba kendo sumo swordplay crochet felting
        glassblowing kitesurfing pantomime puppeteer speedrunning spelunking macrame opera tap-dancing javelin
        reenactment skywatching hula ballroom finger-painting footbag penny-whistle carving bookbinding collage
        belly-dancing blacksmithing beekeeping clogging kiteboarding swamp-football cheese-rolling string-art underwater-hockey speedcubing
        gliding stand-up sword-swallowing balloon-animal mini-golf stilt-walking
    `),

    // work (180)
    work: words(`
        study class lecture assignment homework exam grade score revision textbook
        notes transcription problem answer error question debate teamwork college semester
        career major certification application interview acceptance job wizard-union overtime leave
        salary promotion resignation report document data result workshop badge boss
        subordinate guest client newcomer employee leader supervisor responsibility rule instruction
        briefing handover check equipment technique ability expertise experience competition reward
        praise feedback chance goal inquiry observation experiment creation invention research
        analysis reasoning logic memorization understanding imitation mastery trial-and-error idea inspiration
        persistence immersion diligence perfectionism cooperation delegation apprentice prototype patent burnout
        internship blueprint reverse-engineering bureaucracy paperwork shredder footnote asterisk rubber-stamp photocopy
        hypothesis theorem Eureka brainwave whiteboard red-ink audit algorithm assembly-line union
        automaton apprenticeship cram lesson penmanship intern sabbatical bargain protest red-tape
        volcano-model burnt-out whistleblower conveyor-belt letterhead misfire filing-cabinet job-title signature nametag
        lab-coat draft inkblot scholarship portfolio dissection benchmark clocking-in stencil rough-draft
        cutback commission accountant orchestra ink-pad librarian ink-stain thesis pop-quiz strike
        demonstration economics breakthrough test-tube white-coat stagehand patent-office timer magnification quantum-physics
        archaeology etymology cartography demolition science-fair stunt-double beekeeper astronaut magician detective
        archaeologist lifeguard mortician perfumer lighthouse-keeper spy museum-curator translator swordsmith plumber
    `),

    // modern (169)
    modern: words(`
        impulse sale coupon discount price shipping sold-out restock debt paycheck
        allowance savings bankbook payment refund points subscription trial resale giveaway
        returns bonus computer laptop tablet keyboard mouse speaker monitor screen
        cord wireless power-bank Wi-Fi reception login autocorrect bug update loading
        reboot settings alert messenger number deletion block read-receipt screenshot wallpaper
        selfie filter pixel-ghost comment like follow meme hashtag username multiplayer
        streaming app ad rating link internet collecting value rarity limited-edition
        collectible haggling market-value barter price-tag warranty film-camera instant-photo dial-tone offline
        print headphone-jack pixels captcha cursor buffering spam clickbait popup emoji
        avatar modem floppy-disk screensaver dial-up payphone pager fax USB hologram
        walkie-talkie claw-machine billboard barcode robot drone chatbot virtual-reality NFT crash
        easter-egg paywall livestream thumbnail deepfake pixelation malware gadget screen-time pixel
        rollercoaster facsimile podcast selfie-stick virtual-pet Tamagotchi ring-light speed-dial loudspeaker laser
        QR-code instant-camera pixel-art tracking-number smartphone smart-fridge touchscreen notification mute pop-up
        robo-call keyboard-smash moon-landing intercom airhorn hoverboard bitcoin time-lapse watermark spam-filter
        smartwatch server joystick password-reset haunted-printer thumb-drive rewind-button internet-cafe airplane-mode video-call
        blind-box space-invader screen-burn vaporwave blue-screen robot-vacuum GIF drag-and-drop satellite-dish
    `),

    // abstract (163)
    abstract: words(`
        inevitability fate misfortune possibility probability opportunity criteria reason cause process
        meaning truth common-sense bias contradiction reality curiosity moment eternity end
        freedom rights limit boundary courage effort confidence greed relationship destiny
        love empathy recognition compassion achievement ideal assumption metaphor symbol ambiguity
        uncertainty reverse-gravity inquisitiveness innocence authenticity hypocrisy pretense honesty tolerance restraint
        instinct rationality intuition superiority inferiority vanity satisfaction scarcity stability anxiety
        anticipation liberation awe wonder fairness generosity perspective conviction philosophy essence
        absurdity infinity zero nothingness randomness gravity entropy symmetry inversion anticlimax
        recursion butterfly-effect ripple-effect serendipity immortality irony satire momentum forbidden-fruit simultaneity
        telekinesis omniscience free-will conundrum spark blind-faith concept belief parallelism certainty
        symbolism karma redemption rebirth virtue grace justice morality identity nonexistence
        consciousness nonsense potential mark omnipotence myth obsession risk optimism pessimism
        gamble perfection pretension sensation freefall equality harmony energy inertia duality
        anonymity originality perception mystery epiphany causality irreversibility alternate-reality surrealism absurdism
        fourth-wall ambivalence legend synchronicity irrationality foreshadowing chaos-theory quantum-leap thought-experiment negative-space
        simulation antigravity double-meaning sixth-sense infinite-regress alternate-universe ghostwriter time-paradox utopia dystopia
        hindsight self-fulfilling-prophecy invisibility
    `),

    // universal (163)
    universal: words(`
        footprints company square merchant visitor traveler guide door roof chamber
        firewood ember ash fireplace tale ink gem metal glass wood
        leather cloth rope stone sword bow shield gauntlet castle tower
        cavern ceremony tradition dance spell curse blessing protection contract troupe
        bard artisan blacksmith herbalist envoy signet crest dynasty bloodline succession
        oath omen revelation oracle parchment scroll inscription manuscript codex torch
        brazier incense altar steeple sanctuary charm talisman alchemy spirit ward
        dimension mimic chimera basilisk hydra griffin sphinx kraken unicorn dragon
        phoenix pixie ogre witch familiar mermaid centaur giant fairy portal
        wand potion grimoire runes wizard necromancy divination portcullis enchanted-mirror golem
        jester ravens joust alchemist goblet changeling mandrake crystal-ball tapestry knight
        sorcery broomstick spellbook leviathan minotaur genie cyclops satyr demon angel
        pegasus necromancer wyrm tarrasque dragon-scale fairy-ring chalice valkyrie silver-bullet harp
        paladin wyvern ballista lance colossus wishing-well elf dwarf orc sorcerer
        necropolis homunculus enchanted-forest rune sorceress mirror-world thunderbird spectral-hound gorgon kobold
        harpy leprechaun yeti dryad unicorn-horn ghost-ship eldritch abomination stone-circle cursed-mirror
        magic-beans talking-sword haunted-armor
    `),
};

export const GENERAL_KEYWORD_CATEGORIES = [
    'daily',
    'objects',
    'appearance',
    'food',
    'places',
    'travel',
    'nature',
    'animals',
    'senses',
    'relationship',
    'memories',
    'hobby',
    'work',
    'modern',
    'abstract',
    'universal',
];

export function getKeywordTimePool(hour) {
    if (hour >= 5 && hour < 11) return 'morning';
    if (hour >= 11 && hour < 17) return 'afternoon';
    if (hour >= 17 && hour < 23) return 'evening';
    return 'late_night';
}

export function inspectKeywordPools(pools = KEYWORD_POOLS) {
    const all = Object.values(pools).flat();
    return {
        categories: Object.keys(pools).length,
        total: all.length,
        unique: new Set(all).size,
        counts: Object.fromEntries(
            Object.entries(pools).map(([name, items]) => [name, items.length]),
        ),
    };
}
