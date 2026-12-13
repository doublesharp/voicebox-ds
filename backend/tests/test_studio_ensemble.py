import pytest

from backend.studio.storage import StudioStore, uid
from backend.studio.pronunciation import passage_pronunciation


def apply(store, p, cmd, **args):
    return store.command(p["id"], uid(), p["revision"], cmd, args)


def test_contextual_names(tmp_path):
    store=StudioStore(tmp_path)
    p=store.create_project("News",script="🎙 Mira visits Mira.\n\nMira")
    first,second=p["document"]["passages"]
    rules=[dict(id="usual",source="Mira",replacement="Mihra"),dict(id="guest",source="Mira",replacement="Myra",context="Guest"),dict(id="town",source="Mira",replacement="Meera",context="Portugal")]
    tags=[dict(start=2,rule_id="guest"),dict(start=14,rule_id="town")]
    p=apply(store,p,"set_pronunciation_rules",rules=rules,assignments={first["id"]:tags})
    a,b=p["document"]["passages"]
    assert passage_pronunciation(a,rules)[0]=="🎙 Myra visits Meera."
    assert a["text"]==first["text"] and passage_pronunciation(b,rules)[0]=="Mihra"
    p=apply(store,p,"update_passage",passage_id=a["id"],text="Live "+a["text"])
    assert passage_pronunciation(p["document"]["passages"][0],rules)[0]=="Live 🎙 Myra visits Meera."
    with pytest.raises(ValueError):
        apply(store,p,"set_pronunciation_rules",rules=rules,assignments={a["id"]:tags})
    p=apply(store,p,"set_lock",passage_id=a["id"],locked=True)
    with pytest.raises(ValueError,match="locked"):
        apply(store,p,"set_pronunciation_rules",rules=rules[:-1])
    p=apply(store,p,"undo")
    p=apply(store,p,"set_pronunciation_rules",rules=rules[:-1])
    assert passage_pronunciation(p["document"]["passages"][0],rules)[0]=="Live 🎙 Myra visits Mihra."
    assert p["document"]["passages"][1]["input_revision"]==1

