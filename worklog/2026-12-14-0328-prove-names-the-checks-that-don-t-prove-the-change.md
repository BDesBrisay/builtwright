# prove names the checks that don't prove the change

_2026-12-14 03:28 UTC on `studio`_

Why 11 flows passed without their change: in the local stats, some were BuiltWright's own fixture (the deliberately vague flow), and `prove` counted every changed flow file the same, even when only its wording changed, and counted each subject separately, including subjects expected to fail. Now a passing flow names its new or changed checks that pass on the old app; flows whose checks didn't change say they had nothing to prove; expected-failure subjects are set apart. A proving flow says at which check it failed. stats shows the new counts. New checks in cli/prove; they failed before this change (prove).
