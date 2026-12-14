// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FhevmTest} from "forge-fhevm/FhevmTest.sol";
import {FhevmSmoke} from "../src/FhevmSmoke.sol";
import {FHE} from "@fhevm/solidity/lib/FHE.sol";
import {euint8, externalEuint8} from "encrypted-types/EncryptedTypes.sol";
import {console} from "forge-std/Test.sol";

/// @notice Phase 1 acceptance test: create an encrypted value, use it in an
/// FHE contract operation, and decrypt it by the intended party (user
/// decryption and public decryption + on-chain signature verification).
contract FhevmSmokeTest is FhevmTest {
    FhevmSmoke public smoke;
    address public smokeAddress;
    Account public alice;

    function setUp() public override {
        super.setUp();
        smoke = new FhevmSmoke();
        smokeAddress = address(smoke);
        alice = makeAccount("alice");
    }

    function userDecryptAs(uint256 userPk, bytes32 handle, address contractAddress) internal returns (uint256) {
        bytes memory sig = signUserDecrypt(userPk, contractAddress);
        return userDecrypt(handle, vm.addr(userPk), contractAddress, sig);
    }

    function test_userDecryptRoundTrip() public {
        (externalEuint8 encrypted, bytes memory proof) = encryptUint8(5, smokeAddress);
        smoke.add8(encrypted, proof);
        smoke.allowUser(alice.addr);

        uint256 clear = userDecryptAs(alice.key, euint8.unwrap(smoke.currentStored()), smokeAddress);
        assertEq(clear, 5);
    }

    function test_publicDecryptRoundTrip() public {
        (externalEuint8 encrypted, bytes memory proof) = encryptUint8(42, smokeAddress);
        smoke.add8(encrypted, proof);

        smoke.makePublic();

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(smoke.currentStored());
        (uint256[] memory cleartexts, bytes memory decryptionProof) = publicDecrypt(handles);
        assertEq(cleartexts[0], 42);

        // Back on-chain: the KMS proof must verify against the handle and value.
        smoke.reveal(cleartexts, decryptionProof);
    }
}
