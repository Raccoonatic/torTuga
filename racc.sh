#!/bin/bash
# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    racc.sh                                        ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/01 14:13:13 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/12 13:30:42 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

NEOR='\001\033[3m\033[38;2;255;153;51m\002'
MINT='\001\033[1;38;2;55;250;133m\002'
ORNG='\001\033[1;38;2;255;153;51m\002'
PURP='\001\033[1;38;2;174;5;252m\002'
PINK='\001\033[1;38;2;255;0;251m\002'
BABY='\001\033[1;38;2;0;255;247m\002'
BLOD='\001\033[1;38;2;255;0;0m\002'
LIME='\001\033[1;38;2;0;255;0m\002'
B_WI='\001\033[1;37m'
RSET='\001\033[0m\002'

REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || pwd)

print_separator() {
        echo -e "                   ${PURP}..*${LIME}#${PINK}>${BABY}--${LIME}>${BABY}>${MINT}===========${BABY}<${LIME}<${BABY}--${PINK}<${LIME}#${PURP}*..${RSET}"
}

print_header() {
    local TITLE="$1"
    echo ""
    print_separator
    echo -e "\n               🦝✨   ${BABY}${TITLE}   ✨🦝\n"
    print_separator
    echo ""
}

abort_step() {
    local STEP_NAME="$1"
    local CODE="$2"
    echo -e "\n❌ ${BLOD}ABORTED: ${ORNG}Step ${MINT}'${STEP_NAME}' ${ORNG}failed! ${B_WI}. ${NEOR}Halting execution${B_WI}.${RSET} 🦝\n"
    exit "$CODE"
}

handle_sigint() {
    echo -e "\n\n🛑 ${ORNG}Ctrl+C detected! ${PINK}Input cancelled by user. ${NEOR}Returning safely to shell...${RSET} 🦝\n"
    exit 130
}

run_step() {
    local LABEL="$1"
    shift
    echo -e "                     🦝⚙️  ${BABY}Executing: ${MINT}${LABEL}${RSET}\n"
    "$@"
    local EXIT_CODE=$?
    if [ $EXIT_CODE -ne 0 ]; then
        abort_step "$LABEL" "$EXIT_CODE"
    fi
    echo -e "\n         ${PURP}..*${LIME}#${PINK}>${BABY}--${LIME}>${BABY}>✅ ${MINT}DONE! ${LIME}${LABEL} completed. ${RSET}🦝${BABY}<${LIME}<${BABY}--${PINK}<${LIME}#${PURP}*..${RSET}\n"
    echo ""
}

show_usage() {
	echo -e ""
	print_separator
    echo -e "\n                   🦝 ${MINT}Mapache's little helper 🦝${RSET}\n"
    print_separator
    echo -e "\n${ORNG}Usage: ${MINT}$0 ${BABY}<module>${RSET}\n"
    echo -e "${B_WI} - ${PURP}reset_npm${RSET}"
    echo -e "${B_WI} - ${PURP}git${RSET}"
    echo -e "${B_WI} - ${PURP}launch${RSET}"
    echo -e "${B_WI} - ${PURP}pass${RSET}"
    echo -e "${B_WI} - ${PURP}mix${RSET}\n"
    echo -e "${BABY}reset_npm${B_WI}:${RSET} ${NEOR}Terminates lingering Node processes and performs a\nclean wipe of node_modules.${RSET}\n"
    echo -e "${BABY}git${B_WI}:${RSET} ${NEOR}Stages all workspace changes, displays git status, prompts\nfor the commit message and pushes automatically to your remote.${RSET}\n"
    echo -e "${BABY}launch${B_WI}:${RSET}${RSET} ${NEOR}Executes the verification pipeline: build,\nautomated tests, and launches the local version.${RSET}\n"
    echo -e "${BABY}pass${B_WI}:${RSET} ${NEOR}Prints your local credentials from data/ACCESOS_LOCALES.txt.${RSET}\n"
    echo -e "${BABY}mix${B_WI}:${RSET} ${NEOR}Bundles target directories with repomix for quick context\nsnapshots. Defaults to 'apps shared server cloudflare tests\nPRODUCT.md README.md'${RSET}\n"
    print_separator
    echo ""
}

mod_reset_npm() {
    print_header "RESETTING NODE MODULES"
    cd "$REPO_ROOT" || abort_step "cd $REPO_ROOT" 1

    echo -e "       🦝🔪 ${BABY}Stopping running Node processes...${RSET}\n"
    pkill -f node || true
    sleep 1
    print_separator
    echo ""

    run_step "rm -rf node_modules" rm -rf node_modules
    run_step "npm install" npm install

    echo -e "       🦝🏆 ${MINT}SUCCESS! ${LIME}Dependencies are fresh and ready! 🏆🦝${RSET}\n"
}

mod_git() {
    print_header "GIT STAGE, COMMIT & PUSH"
    cd "$REPO_ROOT" || abort_step "cd $REPO_ROOT" 1

    run_step "git add *" git add .
	git restore --staged .env
    run_step "git status" git status

    trap handle_sigint SIGINT
    echo -e "       🦝📝 ${ORNG}Enter your commit message ${BABY}(or press Ctrl+C to cancel)${ORNG}:${RSET}"
    printf "${MINT}> ${RSET}"
    IFS= read -r COMMIT_MSG
    trap - SIGINT

    if [ -z "${COMMIT_MSG// /}" ]; then
        echo -e "\n❌ ${BLOD}ABORTED: ${ORNG}Commit message cannot be empty! ${NEOR}Nothing was committed.${RSET} 🦝\n"
        exit 1
    fi

    echo ""
    print_separator
    echo ""

    run_step "git commit" git commit -m "$COMMIT_MSG"
    run_step "git push" git push

    echo -e "        🦝🚀 ${MINT}CONGRATULATIONS! ${LIME}Changes pushed to remote! 🚀🦝${RSET}\n"
}

mod_launch() {
    print_header " BUILD, TEST  &  LAUNCH"
    cd "$REPO_ROOT" || abort_step "cd $REPO_ROOT" 1

    run_step "npm run build" npm run build
    run_step "npm test" npm test

    echo -e "    🦝🔥 ${MINT}All checks passed! ${LIME}Starting local development servers...${RSET}\n"
    npm run dev
    EXIT_CODE=$?
    if [ $EXIT_CODE -ne 0 ]; then
        abort_step "npm run dev" "$EXIT_CODE"
    fi
}

mod_pass() {
    print_header "   LOCAL ACCESS INFO   "
    local PASS_FILE="${REPO_ROOT}/data/ACCESOS_LOCALES.txt"

    if [ ! -f "$PASS_FILE" ]; then
        echo -e "❌ ${BLOD}Error: ${ORNG}Could not find ${MINT}$PASS_FILE${ORNG}! Have you started the dev server at least once?${RSET} 🦝\n"
        exit 1
    fi

    echo -e "       🦝🔑 ${BABY}Reading ${MINT}${PASS_FILE}${BABY}:${RSET}\n"
    cat "$PASS_FILE"
    local EXIT_CODE=$?
    if [ $EXIT_CODE -ne 0 ]; then
        abort_step "cat $PASS_FILE" "$EXIT_CODE"
    fi
    echo ""
    print_separator
    echo ""
}

mod_mix() {
    print_header "REPOMIX CONTEXT BUNDLER"
    cd "$REPO_ROOT" || abort_step "cd $REPO_ROOT" 1

    local DEFAULT_INPUT="apps shared server cloudflare tests PRODUCT.md README.md"

    trap handle_sigint SIGINT
    echo -e "     🦝📦 ${ORNG}Enter folder(s) to include ${BABY}(leave blank for default)${B_WI}:${RSET}\n"
    echo -e "  ${PURP}Default${B_WI}: ${MINT}${DEFAULT_INPUT}${RSET}\n"
    printf "${MINT}> ${RSET}"
    IFS= read -r TARGET_INPUT
    trap - SIGINT

    echo ""
    print_separator
    echo ""

    local RAW_TARGETS
    if [ -z "${TARGET_INPUT// /}" ]; then
        echo -e "    🦝✨ ${BABY}Empty input detected — bundling default directories...${RSET}\n"
        RAW_TARGETS="$DEFAULT_INPUT"
    else
        echo -e "🦝🎯 ${BABY}Bundling custom target(s): ${MINT}${TARGET_INPUT}${RSET}\n"
		RAW_TARGETS="$TARGET_INPUT"
    fi

    # Convert space/comma-separated folders or files into Repomix comma-separated globs
    local INCLUDE_GLOBS=""
    local CLEAN_LIST="${RAW_TARGETS//,/ }"
    for ITEM in $CLEAN_LIST; do
        ITEM="${ITEM%/}"
        if [ -d "$ITEM" ]; then
            ENTRY="${ITEM}/**"
        else
            ENTRY="$ITEM"
        fi
        if [ -z "$INCLUDE_GLOBS" ]; then
            INCLUDE_GLOBS="$ENTRY"
        else
            INCLUDE_GLOBS="${INCLUDE_GLOBS},${ENTRY}"
        fi
    done

	run_step "npx repomix" npx repomix --include "$INCLUDE_GLOBS"

    echo -e "         🦝🏆 ${MINT}SUCCESS! ${LIME}Repomix context bundle generated! 🏆🦝${RSET}\n"
}

case "$1" in
    reset_npm)
        mod_reset_npm
        ;;
    git)
        mod_git
        ;;
    launch)
        mod_launch
        ;;
    pass)
        mod_pass
        ;;
    mix)
        mod_mix
        ;;
    *)
        show_usage
        exit 1
        ;;
esac
