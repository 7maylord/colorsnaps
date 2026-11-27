// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FhevmTest} from "forge-fhevm/FhevmTest.sol";

/// @dev Forge's publicDecrypt signs a dynamic uint256[]; the live Zama SDK
/// signs the ABI encoding of each scalar plaintext instead.
abstract contract FhevmScalarProofTest is FhevmTest {
    function publicDecryptBool(bytes32[] memory handles)
        internal
        returns (uint256[] memory cleartexts, bytes memory proof)
    {
        require(handles.length == 1, "Expected one boolean handle");
        (cleartexts,) = publicDecrypt(handles);
        proof = buildDecryptionProof(handles, abi.encode(cleartexts[0] == 1));
    }
}
