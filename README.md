> [!CAUTION]
> This project is abandoned. The idea was cool, but there was too much work to glue all of the pieces together. Maybe it would be possible if I were to write all of the chat and LLM provider libs.

# Mnemonic

<img width="2547" height="1263" alt="image" src="https://github.com/user-attachments/assets/bd7bb2d7-5ceb-4dd8-95dc-3c8abd0530b0" />

Mnemonic is under active development, and some of the core features are not implemented yet.

## What Mnemonic is trying to be

Mnemonic is meant to be a minimal research tool with good primitives that stay out of your way.

It is not trying to be groundbreaking. It is trying to be useful.

Mnemonic is built for individuals. It runs on libSQL, so you can host it wherever you want.

You bring your own API keys. Teams and shared workspaces are possible later if there is a reason to build them, but they are not a priority right now.

## Why I am building it

Current AI tools just output too much text, and there is no good built-in continuation into chats. Carrying context forward feels awkward.

Starting over with a new thread often feels faster than explaining the existing context to an agent.

Companies are putting a lot of focus into coding tools, but I think there is still an empty niche around research tools that can output high-quality data.

## The direction

I am a big Cursor user, and I will defend their UI/UX forever. That is why Mnemonic takes the parts of Cursor's experience that I find "clean".

The tech stack is mostly made of tools I am already familiar with. Mastra is the main exception. I am using it because it makes agents easy to implement.

Every feature is one more thing to keep working, and a tool that tries to cover everything ends up doing none of it well. So the list of what Mnemonic will never do is long, and it is meant to be.

I hope that by having a narrow but flexible feature set, I can focus on the primitives and deliver a great tool. If that means Mnemonic is not the right tool for you, that is a fine outcome — use something that fits better.

This project is not vibe-coded, and I am putting real engineering effort into it. This doesn't mean that I don't use AI at all, it just means that I still care about the craft.

## Status

Mnemonic is in **alpha**.

Alpha means the chat works and I am happy with where it is going. It is not finished, but I cannot think of another big feature that would meaningfully improve how it feels to use. Everything around the chat is still unfinished.

Every technology Mnemonic is built on can be hosted on your own hardware. There is no packaged setup or guide for doing that — how you run it is up to you.

Two things are worth knowing if you host it. Sign-in is passkeys only, and a passkey is bound to the hostname you registered it on, so pick the domain you intend to keep before anyone signs up. Mnemonic also installs to a phone home screen; on iOS an installed app keeps its own cookies separately from Safari, so the first launch asks you to sign in again even though the passkey itself is already on the device.

## Roadmap

There are no dates here. The phases say how settled the project is, not when things land.

**Beta** is about turning a good chat into an app that feels whole. The main part is letting the work you do in a thread become something you keep — notes you own, tied to the subject they are about, instead of context that disappears when the thread does. The rest is everything around it: navigation, search, your account and settings, and the polish that makes it all feel finished. Reaching beta does not mean the end of breaking changes. It means the direction is set.

**v1** marks the stable phase. After that, no breaking changes without a migration guide.

Past that I keep a list of ideas — better ways to research and dig into sources, notes improvements, autocomplete. Some will land in beta, some after v1.
