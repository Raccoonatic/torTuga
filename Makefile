# **************************************************************************** #
#                                                                              #
#                                                    ▒▓              ▓▒        #
#    Makefile                                       ▒▒ ▓▓▓        ▓▓▓ ▒▒       #
#                                                   ▒▒▒░░▒▒░▓░░▓░▒▒░░▒▒▒       #
#    By: Mapache <luis.torcate@huellatina.org>       █░  ░░░ ░░ ░░░  ░█        #
#                                                    ███████░░░░███████        #
#    Created: 2026/12/08 11:26:33 by Mapache        ░▒▒██ ▓  ██  ▓ ██▒▒░       #
#    Updated: 2026/12/12 18:37:09 by Mapache            ▒ ░██  ██░ ▒           #
#                                                          ██████              #
#                                                                              #
# **************************************************************************** #

SHELL := /bin/bash

all: prep tools wizard db_push sync up import_workflows
	@bash -c 'source scripts/lib_ui.sh; echo -e "\n$${LIME}✓ $${MINT}A TorTuga Demente v2 stack is ready!$${RSET} 🐢\n"'

sync: prep
	@./scripts/06_phase3_sync.sh

phase3_sync: sync

import_workflows: prep
	@./scripts/05_import_workflows.sh

export_workflows: prep
	@bash -c 'source scripts/lib_ui.sh; docker_cmd exec -u node tortuga-n8n n8n export:workflow --id=tortugaPhase1Sandbox --output=/home/node/workflows/01_phase1_sandbox.json && echo -e "$${LIME}✓ Exported latest workflow to workflows/01_phase1_sandbox.json$${RSET}"'

prep:
	@chmod +x scripts/*.sh

tools: prep
	@./scripts/01_check_and_tools.sh

wizard: prep
	@./scripts/02_accounts_wizard.sh

db_push: prep
	@./scripts/03_supabase_push.sh

up: prep
	@./scripts/04_stack_control.sh up

down: prep
	@./scripts/04_stack_control.sh down

status: prep
	@./scripts/04_stack_control.sh status

restart: down up

reset: prep
	@./scripts/99_reset.sh

rebirth: reset all

help:
	@echo "Targets: make | make tools | make wizard | make db_push | make sync | make up | make down | make status | make restart | make panic | make reset | make rebirth"

panic: prep
	@./scripts/04_stack_control.sh panic

.PHONY: all prep tools wizard db_push phase3_sync up import_workflows export_workflows down status restart panic reset rebirth help sync
