// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FHE, euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title FhevmSmoke
/// @notice Toolchain check: proves encrypted input, FHE add, ACL grants and proof-checked
/// public decryption work in the local Foundry FHEVM setup.
/// @dev Test fixture only. It is not part of the game and is not deployed; `allowUser` has no access
/// control on purpose.
contract FhevmSmoke is ZamaEthereumConfig {
    euint8 private stored;

    function add8(externalEuint8 encrypted, bytes calldata proof) external {
        euint8 value = FHE.fromExternal(encrypted, proof);
        stored = FHE.add(stored, value);
        FHE.allowThis(stored);
        FHE.allow(stored, msg.sender);
    }

    function allowUser(address user) external {
        FHE.allow(stored, user);
    }

    function currentStored() external view returns (euint8) {
        return stored;
    }

    function makePublic() external {
        FHE.makePubliclyDecryptable(stored);
    }

    function reveal(uint256[] memory cleartexts, bytes memory proof) external {
        bytes32[] memory handles = new bytes32[](cleartexts.length);
        for (uint256 i = 0; i < cleartexts.length; i++) {
            handles[i] = FHE.toBytes32(stored);
        }
        FHE.checkSignatures(handles, abi.encode(cleartexts), proof);
    }
}
