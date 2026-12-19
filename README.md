# Combo Helper v0.2.9

Combo Helper is a community plugin for the official A2Tools DPS Meter. It tracks the buffs and skill cooldowns you choose, then shows a movable icon and plays an optional sound when the combo is ready.

## Installation

1. Download `Combo-Helper-v0.2.9.zip` from [Releases](https://github.com/d4w1nk/combo-helper/releases) and extract it.
2. In the [official A2Tools DPS Meter](https://github.com/taengu/A2Tools-DPS-Meter/releases), go to **Settings → Plugins** and turn on **Plugin developer mode**.
3. Click **Load plugin folder…** and select the extracted **combo-ready** folder.
4. Open **Combo Helper** settings.

## Configure a combo

1. Select a combo from the list to edit it, or select **Create combo** to add one. The list shows each combo's icon and readiness. To delete an entire combo, select the trash icon beside it and confirm **Delete combo**.
2. Use **+ Buff**, **+ Skill**, and **×** to add or remove conditions, then select **Save combo**. For a buff, enter its effect ID or click **Learn** and use the buff once in game. The plugin fills that row when it finds a single timed self-cast buff. A combo with one buff and no skills can alert for that buff on its own.
3. For a skill, choose it from the class-grouped dropdown. Previously saved and recently detected groups outside the catalog appear under **Other cooldown groups**. Enter **Manual CD** in seconds or leave it blank to use game cooldown reports.
4. Open **Overlay & alert** to pick **Overlay icon**, **Animation**, **Show before ready**, and **Alert sound** for the selected combo. Set **Enabled** and click **Save combo**. Use **Test alert** to preview the countdown and ready state.
5. Use **Move icon** to place the selected saved combo's overlay. Drag it or use the four arrows in the panel. Hold Shift with an arrow for larger steps. Select **Lock position** to keep the placement and make the overlay click-through during play.

Every enabled combo is monitored concurrently. At least one condition must be configured. Every buff in a combo must be active, and every skill in it must be ready. A combo can contain just buffs, just skills, or a mix. Each ready combo has its own overlay and plays its configured alert once when it becomes ready. **Ring Wave** sends out two ripples before each repeat. Up to 16 of the plugin's overlays can appear on screen at once. Moving an icon temporarily shows that icon by itself.

Set **Show before ready** to **10**, **5**, **3**, **2**, or **1** second. Combo Helper uses the skill with the latest cooldown deadline and checks that the required buffs can last through it. The icon appears dimmed with the time remaining, then brightens as its square border fills. At the confirmed ready state, the number clears and the selected animation and alert start. **Off** keeps the original ready-only overlay and is the default for existing combos.

Combo Helper saves the latest cooldown end time for each selected skill and character. The countdown resumes from that time after a map change or a plugin restart, and a fresh game report can update it. Buff status is detected again for the current character and map. With a **Manual CD** set and no recorded cooldown, **Ready · Anggaran** means the plugin assumes the skill is ready. Casting while the plugin is closed may make that estimate or a saved countdown differ from the game.

**Windows text-to-speech** lets you choose an installed local voice and enter your own alert text. The default is “Combo ready”. **Kokoro AI (English)** plays the bundled “Combo Ready” clip offline, generated with Kokoro v1.0's `af_heart` voice. [Kokoro model and voice license (Apache 2.0)](https://huggingface.co/hexgrad/Kokoro-82M)

**Precision** tracks effect IDs `140900071` and `140900171`. **Tempest Shot** (`14340000`) satisfies the cooldown condition without a timer because it has [no personal cooldown](https://aion2.tools/db/skill/ranger/tempest-shot).

The skill catalog uses names and group mappings from **Cooldowns 0.3.6 by A2 Tools**. A detected cast or release starts the saved **Manual** timer. Burst Arrow and Explosive Arrow also support your own direct hit when the cast report is missing. When A2Tools receives a cooldown for that use, the row switches to **Game** and counts from the reported time. Enter the final duration you want to use for manual tracking. Manual CD is applied to the next use after saving.

**Bow of Blessing** and **Supporting Fire** have a **Cooldown trigger** section on their skill rows. Choose **Self buff**, enter a positive **Manual CD**, and enter the skill's **Effect ID** or click **Learn effect** and cast it once. If several effects match, or the report only identifies the buff on your character, choose the correct ID in **Detected effects** and click **Use effect**. Click **Save combo** to activate the mapping.

A new application of the mapped buff on your character starts **Manual · Buff**. A report attributed to another caster or a different skill is ignored. If the game omits the source, a manually entered or confirmed matching Effect ID can still trigger the timer, so choose an effect specific to that skill. Regular updates to an existing effect leave the timer running, and a game cooldown report takes priority. **Auto** also uses a new effect when the game identifies you as its caster and includes the matching skill.

Keep the plugin panel loaded in A2Tools DPS Meter. Use the panel's hide or minimize control during gameplay.

## Upgrade from Combo Ready

To update from **Combo Ready**, unload the old folder and load the v0.2.9 **combo-ready** folder in the same A2Tools profile. Existing combos, per-character cooldowns, and icon positions carry over.

## Source and credits

The plugin source is in [combo-ready](combo-ready) and is distributed under [GNU GPL v3.0](LICENSE). The skill catalog adapts names and cooldown groups from [A2 Tools Cooldowns 0.3.6](https://github.com/taengu/A2Tools-Plugins). The bundled voice alert was generated with [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M).
