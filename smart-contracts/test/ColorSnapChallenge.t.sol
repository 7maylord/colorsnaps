// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FhevmScalarProofTest} from "./FhevmScalarProofTest.sol";
import {ColorSnapChallenge} from "../src/ColorSnapChallenge.sol";
import {FHE, ebool, euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {InputProofHelper} from "forge-fhevm/InputProofHelper.sol";
import {FheType} from "@fhevm/host-contracts/contracts/shared/FheType.sol";
import {aclAdd, inputVerifierAdd} from "@fhevm/host-contracts/addresses/FHEVMHostAddresses.sol";

/// @notice Proves the competitive mode's two privacy boundaries: both players
/// can privately decrypt the shared puzzle, while only a proof-verified
/// win/loss boolean becomes public for resolution.
contract ColorSnapChallengeTest is FhevmScalarProofTest {
    ColorSnapChallenge internal challenge;
    address internal challengeAddress;
    Account internal alice;
    Account internal bob;
    Account internal carol;
    uint256 private encryptNonce;

    function setUp() public override {
        super.setUp();
        challenge = new ColorSnapChallenge();
        challengeAddress = address(challenge);
        alice = makeAccount("alice");
        bob = makeAccount("bob");
        carol = makeAccount("carol");
    }

    function createAndStart() internal returns (uint256 challengeId) {
        vm.prank(alice.addr);
        challengeId = challenge.createChallenge();
        vm.prank(bob.addr);
        challenge.joinChallenge(challengeId);
    }

    function userDecryptAs(uint256 userPk, bytes32 handle) internal returns (uint256) {
        return userDecrypt(handle, vm.addr(userPk), challengeAddress, signUserDecrypt(userPk, challengeAddress));
    }

    function targetFor(uint256 challengeId, Account memory player) internal returns (uint8[5] memory ids) {
        vm.prank(player.addr);
        euint8[5] memory ciphertexts = challenge.getPuzzleCiphertexts(challengeId);
        for (uint256 i; i < 5; ++i) {
            ids[i] = uint8(userDecryptAs(player.key, FHE.toBytes32(ciphertexts[i])));
        }
    }

    function encryptFive(uint8[5] memory values, address user)
        internal
        returns (externalEuint8[5] memory externalHandles, bytes memory inputProof)
    {
        bytes32[] memory handles = new bytes32[](5);
        for (uint256 i; i < 5; ++i) {
            ++encryptNonce;
            bytes memory ciphertext =
                abi.encodePacked(keccak256(abi.encodePacked(values[i], uint8(FheType.Uint8), encryptNonce)));
            handles[i] =
                InputProofHelper.computeInputHandle(ciphertext, uint8(i), FheType.Uint8, aclAdd, uint64(block.chainid));
            _plaintexts[handles[i]] = values[i];
            externalHandles[i] = externalEuint8.wrap(handles[i]);
        }
        bytes32 domainSeparator = InputProofHelper.computeInputVerifierDomainSeparator(inputVerifierAdd, block.chainid);
        bytes32 digest = InputProofHelper.computeInputVerificationDigest(
            handles, user, challengeAddress, block.chainid, EMPTY_EXTRA_DATA, domainSeparator
        );
        bytes[] memory signatures = new bytes[](1);
        signatures[0] = _signDigest(MOCK_INPUT_SIGNER_PK, digest);
        inputProof = InputProofHelper.assembleInputProof(handles, signatures, EMPTY_EXTRA_DATA);
    }

    function submitFor(uint256 challengeId, Account memory player, uint8[5] memory solution) internal {
        (externalEuint8[5] memory submitted, bytes memory proof) = encryptFive(solution, player.addr);
        vm.prank(player.addr);
        challenge.submitSolution(challengeId, submitted, proof);
    }

    function finalizeFor(uint256 challengeId, address player) internal {
        ebool result = challenge.getPublicResultCiphertext(challengeId, player);
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(result);
        (uint256[] memory cleartexts, bytes memory proof) = publicDecryptBool(handles);
        challenge.finalizeResult(challengeId, player, cleartexts, proof);
    }

    function test_playersPrivatelyDecryptTheSameRandomPuzzle() public {
        uint256 challengeId = createAndStart();
        uint8[5] memory aliceTarget = targetFor(challengeId, alice);
        uint8[5] memory bobTarget = targetFor(challengeId, bob);
        uint256 sum;
        for (uint256 i; i < 5; ++i) {
            assertEq(aliceTarget[i], bobTarget[i]);
            sum += aliceTarget[i];
            for (uint256 j = i + 1; j < 5; ++j) {
                assertTrue(aliceTarget[i] != aliceTarget[j]);
            }
        }
        assertEq(sum, 10);
    }

    function test_publicProofRevealsOnlyWinLossAndResolvesWinner() public {
        uint256 challengeId = createAndStart();
        submitFor(challengeId, alice, targetFor(challengeId, alice));
        uint8[5] memory wrong = [uint8(0), 0, 0, 0, 0];
        submitFor(challengeId, bob, wrong);

        finalizeFor(challengeId, alice.addr);
        finalizeFor(challengeId, bob.addr);
        challenge.resolveChallenge(challengeId);

        (,,,,, address winner,,) = challenge.getChallenge(challengeId);
        assertEq(winner, alice.addr);
    }

    function test_nonPlayerCannotReadPuzzleCiphertexts() public {
        uint256 challengeId = createAndStart();
        vm.expectRevert("Not a challenge player");
        challenge.getPuzzleCiphertexts(challengeId);
    }

    // ------------------------------------------------------------------
    // Join / cancel lifecycle
    // ------------------------------------------------------------------

    function test_joinRejectsCreatorAndAlreadyStartedChallenge() public {
        vm.prank(alice.addr);
        uint256 challengeId = challenge.createChallenge();

        vm.prank(alice.addr);
        vm.expectRevert("Cannot join your challenge");
        challenge.joinChallenge(challengeId);

        vm.prank(bob.addr);
        challenge.joinChallenge(challengeId);

        vm.prank(carol.addr);
        vm.expectRevert("Challenge not waiting");
        challenge.joinChallenge(challengeId);
    }

    function test_creatorCanCancelWaitingChallenge() public {
        vm.prank(alice.addr);
        uint256 challengeId = challenge.createChallenge();

        vm.prank(alice.addr);
        challenge.cancelChallenge(challengeId);

        (,, ColorSnapChallenge.ChallengeStatus status,,,,,) = challenge.getChallenge(challengeId);
        assertEq(uint8(status), uint8(ColorSnapChallenge.ChallengeStatus.CANCELLED));
    }

    function test_cancelRejectsNonCreatorAndActiveChallenge() public {
        vm.prank(alice.addr);
        uint256 challengeId = challenge.createChallenge();

        vm.prank(bob.addr);
        vm.expectRevert("Cannot cancel challenge");
        challenge.cancelChallenge(challengeId);

        vm.prank(bob.addr);
        challenge.joinChallenge(challengeId);

        vm.prank(alice.addr);
        vm.expectRevert("Cannot cancel challenge");
        challenge.cancelChallenge(challengeId);
    }

    // ------------------------------------------------------------------
    // Submission guards
    // ------------------------------------------------------------------

    function test_submitRejectsNonPlayerAndExpiredChallenge() public {
        uint256 challengeId = createAndStart();
        externalEuint8[5] memory emptySubmission;

        vm.prank(carol.addr);
        vm.expectRevert("Not a challenge player");
        challenge.submitSolution(challengeId, emptySubmission, "");

        (externalEuint8[5] memory submitted, bytes memory proof) =
            encryptFive(targetFor(challengeId, alice), alice.addr);
        vm.warp(block.timestamp + 5 minutes + 1);

        vm.prank(alice.addr);
        vm.expectRevert("Challenge expired");
        challenge.submitSolution(challengeId, submitted, proof);
    }

    function test_submitRejectsWaitingChallenge() public {
        vm.prank(alice.addr);
        uint256 challengeId = challenge.createChallenge();
        externalEuint8[5] memory emptySubmission;

        vm.prank(alice.addr);
        vm.expectRevert("Challenge not active");
        challenge.submitSolution(challengeId, emptySubmission, "");
    }

    function test_submitRejectsSecondSubmission() public {
        uint256 challengeId = createAndStart();
        (externalEuint8[5] memory submitted, bytes memory proof) =
            encryptFive(targetFor(challengeId, alice), alice.addr);

        vm.prank(alice.addr);
        challenge.submitSolution(challengeId, submitted, proof);

        vm.prank(alice.addr);
        vm.expectRevert("Already submitted");
        challenge.submitSolution(challengeId, submitted, proof);
    }

    function test_getPublicResultCiphertextGuards() public {
        uint256 challengeId = createAndStart();

        vm.prank(carol.addr);
        vm.expectRevert("Not a challenge player");
        challenge.getPublicResultCiphertext(challengeId, carol.addr);

        vm.expectRevert("Solution not submitted");
        challenge.getPublicResultCiphertext(challengeId, alice.addr);
    }

    // ------------------------------------------------------------------
    // Finalization guards
    // ------------------------------------------------------------------

    function test_finalizeResultGuards() public {
        uint256 challengeId = createAndStart();
        uint256[] memory valid = new uint256[](1);
        valid[0] = 1;
        bytes memory emptyProof = "";

        vm.expectRevert("Not a challenge player");
        challenge.finalizeResult(challengeId, carol.addr, valid, emptyProof);

        vm.expectRevert("Solution not submitted");
        challenge.finalizeResult(challengeId, alice.addr, valid, emptyProof);

        submitFor(challengeId, alice, targetFor(challengeId, alice));

        uint256[] memory noCleartexts = new uint256[](0);
        vm.expectRevert("Invalid result");
        challenge.finalizeResult(challengeId, alice.addr, noCleartexts, emptyProof);

        uint256[] memory outOfRange = new uint256[](1);
        outOfRange[0] = 2;
        vm.expectRevert("Invalid result");
        challenge.finalizeResult(challengeId, alice.addr, outOfRange, emptyProof);

        ebool result = challenge.getPublicResultCiphertext(challengeId, alice.addr);
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(result);
        (uint256[] memory cleartexts, bytes memory proof) = publicDecryptBool(handles);

        uint256[] memory tampered = new uint256[](1);
        tampered[0] = cleartexts[0] == 1 ? 0 : 1;
        vm.expectRevert();
        challenge.finalizeResult(challengeId, alice.addr, tampered, proof);

        challenge.finalizeResult(challengeId, alice.addr, cleartexts, proof);

        vm.expectRevert("Result finalized");
        challenge.finalizeResult(challengeId, alice.addr, cleartexts, proof);
    }

    // ------------------------------------------------------------------
    // Resolution branches
    // ------------------------------------------------------------------

    function test_resolveRequiresActiveChallenge() public {
        vm.prank(alice.addr);
        uint256 challengeId = challenge.createChallenge();

        vm.expectRevert("Challenge not active");
        challenge.resolveChallenge(challengeId);
    }

    function test_resolveRevertsWhileResultsPending() public {
        uint256 challengeId = createAndStart();

        vm.expectRevert("Results pending");
        challenge.resolveChallenge(challengeId);
    }

    function test_resolveAwardsWinToOnlySolver() public {
        uint256 challengeId = createAndStart();
        uint8[5] memory wrong = [uint8(0), 0, 0, 0, 0];
        submitFor(challengeId, alice, wrong);
        submitFor(challengeId, bob, targetFor(challengeId, bob));

        finalizeFor(challengeId, alice.addr);
        finalizeFor(challengeId, bob.addr);
        challenge.resolveChallenge(challengeId);

        (,,,,, address winner,,) = challenge.getChallenge(challengeId);
        assertEq(winner, bob.addr);
    }

    function test_resolveBreaksTieByEarlierSubmission() public {
        uint256 challengeId = createAndStart();
        submitFor(challengeId, alice, targetFor(challengeId, alice));
        vm.warp(block.timestamp + 1);
        submitFor(challengeId, bob, targetFor(challengeId, bob));

        finalizeFor(challengeId, alice.addr);
        finalizeFor(challengeId, bob.addr);
        challenge.resolveChallenge(challengeId);

        (,,,,, address winner,,) = challenge.getChallenge(challengeId);
        assertEq(winner, alice.addr);
    }

    function test_resolveAwardsWinToLaterSolverWhenFirstSolverIsSlower() public {
        uint256 challengeId = createAndStart();
        submitFor(challengeId, bob, targetFor(challengeId, bob));
        vm.warp(block.timestamp + 1);
        submitFor(challengeId, alice, targetFor(challengeId, alice));

        finalizeFor(challengeId, bob.addr);
        finalizeFor(challengeId, alice.addr);
        challenge.resolveChallenge(challengeId);

        (,,,,, address winner,,) = challenge.getChallenge(challengeId);
        assertEq(winner, bob.addr);
    }

    function test_resolveAfterGraceUsesOnlyFinalizedResult() public {
        uint256 challengeId = createAndStart();
        submitFor(challengeId, alice, targetFor(challengeId, alice));
        finalizeFor(challengeId, alice.addr);

        vm.warp(block.timestamp + 1 hours + 5 minutes + 1);
        challenge.resolveChallenge(challengeId);

        (,,,,, address winner,,) = challenge.getChallenge(challengeId);
        assertEq(winner, alice.addr);
    }

    function test_resolveAfterGraceAwardsWinToOnlySolver() public {
        uint256 challengeId = createAndStart();
        submitFor(challengeId, bob, targetFor(challengeId, bob));
        finalizeFor(challengeId, bob.addr);

        vm.warp(block.timestamp + 1 hours + 5 minutes + 1);
        challenge.resolveChallenge(challengeId);

        (,,,,, address winner,,) = challenge.getChallenge(challengeId);
        assertEq(winner, bob.addr);
    }

    function test_resolveAfterGraceLeavesNoWinnerWhenOnlySolverFailed() public {
        uint256 challengeId = createAndStart();
        uint8[5] memory wrong = [uint8(0), 0, 0, 0, 0];
        submitFor(challengeId, alice, wrong);
        finalizeFor(challengeId, alice.addr);

        vm.warp(block.timestamp + 1 hours + 5 minutes + 1);
        challenge.resolveChallenge(challengeId);

        (,, ColorSnapChallenge.ChallengeStatus status,,, address winner,,) = challenge.getChallenge(challengeId);
        assertEq(uint8(status), uint8(ColorSnapChallenge.ChallengeStatus.RESOLVED));
        assertEq(winner, address(0));
    }
}
