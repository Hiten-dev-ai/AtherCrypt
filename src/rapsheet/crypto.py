from __future__ import annotations

import os
from dataclasses import dataclass

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC


MAGIC = b"RAPSHEET_VAULT_V1"
SALT_SIZE = 16
KEY_SIZE = 32
NONCE_SIZE = 12
PBKDF2_ITERATIONS = 600_000


class CryptoError(Exception):
    """Raised when vault encryption or verification fails."""


@dataclass(frozen=True)
class VaultKey:
    key: bytes

    @classmethod
    def derive(cls, password: str, salt: bytes) -> "VaultKey":
        kdf = PBKDF2HMAC(
            algorithm=hashes.SHA256(),
            length=KEY_SIZE,
            salt=salt,
            iterations=PBKDF2_ITERATIONS,
        )
        return cls(kdf.derive(password.encode("utf-8")))

    def encrypt(self, data: bytes, associated_data: bytes | None = None) -> bytes:
        nonce = os.urandom(NONCE_SIZE)
        return nonce + AESGCM(self.key).encrypt(nonce, data, associated_data)

    def decrypt(self, encrypted_data: bytes, associated_data: bytes | None = None) -> bytes:
        if len(encrypted_data) <= NONCE_SIZE:
            raise CryptoError("Encrypted payload is too short.")

        nonce = encrypted_data[:NONCE_SIZE]
        ciphertext = encrypted_data[NONCE_SIZE:]

        try:
            return AESGCM(self.key).decrypt(nonce, ciphertext, associated_data)
        except InvalidTag as exc:
            raise CryptoError("Invalid password or corrupted encrypted payload.") from exc


def create_meta_blob(password: str) -> bytes:
    salt = os.urandom(SALT_SIZE)
    key = VaultKey.derive(password, salt)
    return salt + key.encrypt(MAGIC)


def unlock_meta_blob(password: str, blob: bytes) -> VaultKey:
    if len(blob) <= SALT_SIZE + NONCE_SIZE:
        raise CryptoError("Vault metadata is missing or corrupted.")

    salt = blob[:SALT_SIZE]
    encrypted_payload = blob[SALT_SIZE:]
    key = VaultKey.derive(password, salt)

    if key.decrypt(encrypted_payload) != MAGIC:
        raise CryptoError("Vault verification failed.")

    return key
