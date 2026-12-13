"""Original fictional material for the bundled sample universe."""
from .storage import Library

CHAPTER = """The sea forgot its own name the morning the bells went silent.

Mara Vey stood at the end of the east pier, watching the tide carry white feathers into the harbor. There were no gulls above the water. There hadn't been any for three days.

Behind her, the city of Vael woke slowly. Shutters opened. A baker dragged a sack of flour across the cobbles. Somewhere up on the hill, a child laughed, and the sound seemed impossibly ordinary.

“You’re early,” said a voice behind her.

Mara turned. Cael was leaning against a mooring post, his coat the color of wet slate. He held two tin cups by their handles.

“I didn’t sleep,” she said.

He gave her a cup. The coffee was bitter and very hot. They stood without speaking until the first ferry came around the headland, its lamps still lit in the pale morning."""

SECOND = """By the time they reached the Archive, rain had darkened the stone steps. Mara slipped the broken seal from her coat pocket and laid it on the keeper's desk.

The keeper did not touch it. “Where did you find this?”

“On my father's boat.”"""

THIRD = """At low tide, the path to the Lantern Road rose out of the bay. From the hill it looked like a stitch drawn through the water.

Mara waited for the others at the first marker, her father's map folded against the wind."""


def seed(library: Library) -> dict:
    project = library.create("The Tidebound Chronicles")
    key = project["id"]

    def add(title: str, kind: str, parent: str | None = None, text: str = "", **meta: object) -> dict:
        return library.add(key, title, kind, parent, text, meta)

    mara = add("Mara Vey", "entry", text="A cartographer's apprentice who hears the tide before it turns. She returns to Vael after her father disappears.",
               category="Characters", aliases=["Mara"], canon="Established canon", source="The Salt and the Silence, chapter 1",
               fields={"Titles": "Apprentice cartographer", "Motivations": "Find her missing father", "Whereabouts": "East pier"})
    cael = add("Cael", "entry", text="A ferry pilot on the old Vael route. He knows which boats still sail without a bell.", category="Characters", aliases=[])
    vael = add("Vael", "entry", text="A harbor city built in seven terraces. Its eastern pier is the oldest surviving structure.",
               category="Places", aliases=["the harbor city"])
    archive = add("The Archive", "entry", text="The tide registers were kept here before the bells fell silent.", category="Places")
    thread = add("The silent bells", "thread", text="Find out what stopped the harbor bells and what Mara’s father knew.", status="Open")
    series = add("The Tidebound Chronicles", "series")
    book = add("The Salt and the Silence", "book", series["id"], goal=80000)
    part = add("Part I · Low Water", "part", book["id"])
    chapter = add("The Bells of Vael", "chapter", part["id"], CHAPTER, status="Draft", pov=mara["id"],
                  location=vael["id"], date="3rd of Saltwane, 417 AE", story_order=4170303,
                  goal=2000, synopsis="Mara returns to the harbor on the morning the bells fall silent.",
                  present=[mara["id"], cael["id"]], threads=[thread["id"]], tone="Uneasy")
    add("A Debt of Salt", "chapter", part["id"], SECOND, status="Draft", pov=mara["id"], location=archive["id"], goal=1800)
    add("The Lantern Road", "chapter", part["id"], THIRD, status="Outline", goal=1800)
    add("What the Water Keeps", "chapter", part["id"], status="Outline", goal=1800)
    add("Part II · High Water", "part", book["id"])
    add("The bells fall silent", "event", text="The harbor bells stop ringing just before dawn.",
        date="3rd of Saltwane, 417 AE", story_order=4170303, narrative_order=1, participants=[mara["id"], vael["id"]], chapter=chapter["id"])
    add("Decide what the feathers mean", "note", text="Are the feathers a warning, an aftermath, or a clue left by someone on the ferry?", inbox=True)
    add("Read through the harbor scene", "task", linked=chapter["id"], done=False)
    with library.lock(key):
        project = library.load(key)
        project["relationships"].append({"id": "sample-ferry", "from": cael["id"], "to": vael["id"], "type": "Inhabits",
                                         "directed": True, "start": None, "end": None, "book": book["id"], "culture": ""})
        library.save_manifest(project)
    return project
