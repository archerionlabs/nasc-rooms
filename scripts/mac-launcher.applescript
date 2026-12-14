-- What NASC Rooms.app runs. macOS hands a clicked nasc-rooms:// link to an app as an Apple Event, not as an
-- argument, so this applet takes it and starts the program beside it as `nasc-rooms open --hidden LINK`, the link
-- one quoted argument, in the background with no Terminal window, as the Windows link does. Opened alone, it starts
-- `nasc-rooms open --hidden`. The program then shows only its page, says a refusal on a small page of its own, and
-- opens a Terminal window for the join. scripts/build-mac-app.mjs compiles it with osacompile.

on run
	startProgram({})
end run

on open location theLink
	startProgram({theLink})
end open location

on startProgram(extraArgs)
	set cmd to "exec " & quoted form of (POSIX path of (path to me) & "Contents/MacOS/nasc-rooms") & " open --hidden"
	repeat with anArg in extraArgs
		set cmd to cmd & " " & quoted form of (anArg as text)
	end repeat
	-- An app starts with a short PATH, without the folders where a person's AI tools are, so PATH is read from
	-- their own shell, as Terminal would set it up. Only PATH, on a line of its own that nothing else the shell prints
	-- can join: the link never passes through that shell.
	do shell script "(p=$(\"${SHELL:-/bin/zsh}\" -ilc 'printf \"\\nNASC_ROOMS_PATH=%s\\n\" \"$PATH\"' </dev/null 2>/dev/null | sed -n 's/^NASC_ROOMS_PATH=//p' | tail -n 1); PATH=${p:-$PATH}; export PATH; " & cmd & ") </dev/null >/dev/null 2>&1 &"
end startProgram
