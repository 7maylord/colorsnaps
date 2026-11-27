// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.27;

import {FhevmTest} from "forge-fhevm/FhevmTest.sol";
import {ColorSnapArcade, IColorSnapDailyResults} from "../src/ColorSnapArcade.sol";
import {ColorSnapArcadeGasless, IColorSnapArcadeLegacy} from "../src/ColorSnapArcadeGasless.sol";
import {FHE, ebool, euint8, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {InputProofHelper} from "forge-fhevm/InputProofHelper.sol";
import {FheType} from "@fhevm/host-contracts/contracts/shared/FheType.sol";
import {aclAdd, inputVerifierAdd} from "@fhevm/host-contracts/addresses/FHEVMHostAddresses.sol";

contract GaslessDailyStub is IColorSnapDailyResults {
    mapping(uint256 => mapping(address => bool)) internal wins;
    function setWin(uint256 day, address player) external { wins[day][player] = true; }
    function getPlayerResult(uint256 day, address player) external view returns (bool, bool, bool, bool, uint256) {
        bool win = wins[day][player];
        return (win, win, win, win, 0);
    }
}

contract ColorSnapArcadeGaslessTest is FhevmTest {
    ColorSnapArcade internal legacy;
    GaslessDailyStub internal daily;
    ColorSnapArcadeGasless internal arcade;
    Account internal alice;
    Account internal bob;
    Account internal sponsor;
    uint256 private inputNonce;

    function setUp() public override {
        super.setUp();
        daily = new GaslessDailyStub();
        legacy = new ColorSnapArcade(daily);
        alice = makeAccount("alice");
        bob = makeAccount("bob");
        sponsor = makeAccount("sponsor");
        arcade = new ColorSnapArcadeGasless(IColorSnapArcadeLegacy(address(legacy)), sponsor.addr);
    }

    function testOnlySponsorCreatesAndPermitCannotReplay() public {
        vm.prank(alice.addr); vm.expectRevert("Only relayer"); arcade.createClassicGameFor(alice.addr, bytes32(uint256(1)));
        vm.prank(sponsor.addr); uint256 id = arcade.createClassicGameFor(alice.addr, bytes32(uint256(1)));
        assertEq(id, 1);
        (address player, uint8 size,,,,) = arcade.getGame(id);
        assertEq(player, alice.addr);
        assertEq(size, 5);
        vm.prank(sponsor.addr); vm.expectRevert("Invalid permit"); arcade.createClassicGameFor(alice.addr, bytes32(uint256(1)));
    }

    function testSponsoredSubmissionRequiresPlayerSignatureAndCarriesLegacyPoints() public {
        daily.setWin(1, alice.addr);
        vm.prank(alice.addr); legacy.claimDaily(1);
        vm.prank(alice.addr); legacy.createClassicGame();
        vm.prank(alice.addr); legacy.endGame(1);
        vm.prank(sponsor.addr); uint256 id = arcade.createClassicGameFor(alice.addr, bytes32(uint256(7)));
        uint8[] memory target = _target(id);
        (externalEuint8[] memory inputs, bytes memory proof) = _inputs(target);
        uint256 deadline = block.timestamp + 300;
        bytes memory signature = _sign(arcade.submitDigest(id, alice.addr, inputs, proof, deadline), alice.key);
        bytes memory badSignature = _sign(arcade.submitDigest(id, alice.addr, inputs, proof, deadline), bob.key);

        vm.prank(bob.addr); vm.expectRevert("Only relayer"); arcade.submitSolutionFor(id, alice.addr, inputs, proof, deadline, signature);
        vm.prank(sponsor.addr); vm.expectRevert("Invalid signature"); arcade.submitSolutionFor(id, alice.addr, inputs, proof, deadline, badSignature);
        vm.prank(sponsor.addr); arcade.submitSolutionFor(id, alice.addr, inputs, proof, deadline, signature);
        assertEq(arcade.nonces(alice.addr), 1);
        vm.prank(sponsor.addr); vm.expectRevert("Invalid signature"); arcade.submitSolutionFor(id, alice.addr, inputs, proof, deadline, signature);
        ebool result = arcade.getPublicResultCiphertext(id);
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(result);
        (uint256[] memory cleartexts, bytes memory resultProof) = publicDecrypt(handles);
        vm.prank(sponsor.addr); arcade.finalizeResult(id, cleartexts, resultProof);
        assertEq(arcade.totalPoints(alice.addr), 30);
        assertEq(arcade.totalCompletedGames(alice.addr), 1);
        ColorSnapArcadeGasless.LeaderboardEntry[] memory board = arcade.getLeaderboard(0, 10);
        assertEq(board.length, 1);
        assertEq(board[0].player, alice.addr);
        assertEq(board[0].points, 30);
    }

    function testSignatureExpires() public {
        vm.prank(sponsor.addr); uint256 id = arcade.createClassicGameFor(alice.addr, bytes32(uint256(2)));
        (externalEuint8[] memory inputs, bytes memory proof) = _inputs(_target(id));
        uint256 deadline = block.timestamp + 1;
        bytes memory signature = _sign(arcade.submitDigest(id, alice.addr, inputs, proof, deadline), alice.key);
        vm.warp(deadline + 1);
        vm.prank(sponsor.addr); vm.expectRevert("Authorization expired"); arcade.submitSolutionFor(id, alice.addr, inputs, proof, deadline, signature);
    }

    function _target(uint256 id) internal returns (uint8[] memory values) {
        vm.prank(alice.addr);
        euint8[] memory ciphertexts = arcade.getPuzzleCiphertexts(id);
        values = new uint8[](ciphertexts.length);
        for (uint256 i; i < values.length; ++i) {
            values[i] = uint8(userDecrypt(FHE.toBytes32(ciphertexts[i]), alice.addr, address(arcade), signUserDecrypt(alice.key, address(arcade))));
        }
    }

    function _inputs(uint8[] memory values) internal returns (externalEuint8[] memory inputs, bytes memory proof) {
        bytes32[] memory handles = new bytes32[](values.length);
        inputs = new externalEuint8[](values.length);
        for (uint256 i; i < values.length; ++i) {
            ++inputNonce;
            bytes memory ciphertext = abi.encodePacked(keccak256(abi.encodePacked(values[i], uint8(FheType.Uint8), inputNonce)));
            handles[i] = InputProofHelper.computeInputHandle(ciphertext, uint8(i), FheType.Uint8, aclAdd, uint64(block.chainid));
            _plaintexts[handles[i]] = values[i];
            inputs[i] = externalEuint8.wrap(handles[i]);
        }
        bytes32 domain = InputProofHelper.computeInputVerifierDomainSeparator(inputVerifierAdd, block.chainid);
        bytes32 digest = InputProofHelper.computeInputVerificationDigest(handles, sponsor.addr, address(arcade), block.chainid, EMPTY_EXTRA_DATA, domain);
        bytes[] memory signatures = new bytes[](1);
        signatures[0] = _signDigest(MOCK_INPUT_SIGNER_PK, digest);
        proof = InputProofHelper.assembleInputProof(handles, signatures, EMPTY_EXTRA_DATA);
    }

    function _sign(bytes32 digest, uint256 key) internal returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }
}
