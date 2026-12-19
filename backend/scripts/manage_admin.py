"""Manage superadmins against the explicitly supplied remote database.

Examples (PowerShell, from the repository root):
  $env:DATABASE_URL = 'postgresql://...'
  .\\venv\\Scripts\\python.exe backend\\scripts\\manage_admin.py list
  .\\venv\\Scripts\\python.exe backend\\scripts\\manage_admin.py create --email admin@example.com --name 'Admin'

This script deliberately refuses SQLite so a local database cannot be changed
by accident while administering the hosted application.
"""

import argparse
import os
import sys
from getpass import getpass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

database_url = os.environ.get("DATABASE_URL", "").strip()
if not database_url or database_url.startswith(("sqlite://", "sqlite:")):
    raise SystemExit("ERROR: define DATABASE_URL con la base PostgreSQL real; SQLite está bloqueada.")

from app.database.base import Base  # noqa: E402
from app.database.connection import engine, SessionLocal  # noqa: E402
from app.models.activity import Activity  # noqa: F401,E402
from app.models.activity_group import ActivityGroup  # noqa: F401,E402
from app.models.accepted_schedule import AcceptedSchedule  # noqa: F401,E402
from app.models.group_participant import GroupParticipant  # noqa: F401,E402
from app.models.person import Person  # noqa: F401,E402
from app.models.project import GuestSession, Project, ProjectInvite, ProjectMembership  # noqa: F401,E402
from app.models.proposal_attendance import ProposalAttendance  # noqa: F401,E402
from app.models.proposal_history import ProposalHistory  # noqa: F401,E402
from app.models.proposed_schedule import ProposedSchedule  # noqa: F401,E402
from app.models.proposed_session import ProposedSession  # noqa: F401,E402
from app.models.restriction import Restriction  # noqa: F401,E402
from app.models.space import Space  # noqa: F401,E402
from app.models.space_reservation import SpaceReservation  # noqa: F401,E402
from app.models.time_block import TimeBlock  # noqa: F401,E402
from app.models.user import PasswordRecoveryRequest, User, UserSession  # noqa: F401,E402
from app.core.security import hash_password, normalize_email, validate_password  # noqa: E402


def ensure_schema() -> None:
    Base.metadata.create_all(bind=engine)


def list_admins() -> None:
    with SessionLocal() as db:
        admins = db.query(User).filter(User.system_role == "superadmin").order_by(User.id_user).all()
        if not admins:
            print("No hay superadmins.")
            return
        for user in admins:
            print(f"{user.id_user}\t{user.name}\t{user.email}\tactivo={user.active}\tcambio_pendiente={user.must_change_password}")


def create_admin(name: str, email: str) -> None:
    password = getpass("Contraseña temporal (mínimo 12 caracteres): ")
    confirmation = getpass("Repite la contraseña: ")
    if password != confirmation:
        raise SystemExit("ERROR: las contraseñas no coinciden.")
    try:
        validate_password(password)
    except ValueError as exc:
        raise SystemExit(f"ERROR: {exc}") from exc

    normalized_email = normalize_email(email)
    with SessionLocal() as db:
        if db.query(User).filter(User.email == normalized_email).first():
            raise SystemExit("ERROR: ese correo ya existe.")
        user = User(
            name=name.strip(),
            email=normalized_email,
            password_hash=hash_password(password),
            system_role="superadmin",
            must_change_password=True,
        )
        db.add(user)
        db.commit()
        print(f"Superadmin creado: id={user.id_user}, email={user.email}. Debe cambiar la contraseña al entrar.")


def main() -> None:
    parser = argparse.ArgumentParser(description="Administración segura de superadmins")
    subparsers = parser.add_subparsers(dest="command", required=True)
    subparsers.add_parser("list", help="listar superadmins")
    create = subparsers.add_parser("create", help="crear un superadmin")
    create.add_argument("--name", required=True)
    create.add_argument("--email", required=True)
    args = parser.parse_args()
    ensure_schema()
    if args.command == "list":
        list_admins()
    else:
        create_admin(args.name, args.email)


if __name__ == "__main__":
    main()
