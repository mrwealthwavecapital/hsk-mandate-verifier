// SPDX-License-Identifier: MIT
// MandateReceiptRegistry — on-chain record of HSP Payment Mandate
// settlements on HSK Chain.
//
// Why this contract exists: HSP turns an on-chain hash into an auditable,
// compliant financial credential. This registry is the credential store:
// for each settled mandate it records the mandate digest, the settlement
// transaction hash, payer, payee, amount and token — so any third party
// can re-verify a settlement receipt without trusting the agents involved.
//
// Deployment status (honest): NOT YET DEPLOYED. The hackathon requires
// mainnet deployment only for teams selected for the demo (announced
// Dec 4) and for winners claiming a prize. Deployment is a ~0.5–0.75 HSK
// spend (see DEPLOYMENT-COST.md) that the $0 rule bars until a demo slot
// or win makes it necessary. Testnet deployment is free (faucet HSK) and
// is the first step once a wallet is funded from the faucet.
// Compile:  npx -y solc --bin --abi MandateReceiptRegistry.sol
//           (or: forge create --rpc-url https://testnet.hsk.xyz --chain-id 133)
// Deploy:   see contracts/deploy.md
pragma solidity ^0.8.20;

contract MandateReceiptRegistry {
    struct Settlement {
        bytes32 txHash;      // on-chain settlement transaction hash
        address payer;       // paying agent's wallet
        address payee;       // receiving agent's wallet
        uint256 amount;      // amount in the token's smallest unit
        address token;       // token contract, or address(0) for native HSK
        uint256 chainId;     // 177 = HSK mainnet, 133 = HSK testnet
        uint256 settledAt;   // block.timestamp when recorded
        address recorder;    // who recorded it (either agent, or the gateway)
    }

    // mandateDigest (sha256 of the canonical mandate JSON) -> settlement.
    mapping(bytes32 => Settlement) public settlements;

    event SettlementRecorded(
        bytes32 indexed mandateDigest,
        bytes32 indexed txHash,
        address indexed payer,
        address payee,
        uint256 amount,
        address token,
        uint256 chainId
    );

    /// @notice Record a settlement that has already been verified off-chain
    /// by the 3-point check (hash resolves, status Success, payer/payee/
    /// amount/token match). One settlement per mandate digest: a mandate
    /// authorizes exactly one payment, so a second record is rejected.
    /// @dev The contract does NOT re-verify the transaction itself — the
    /// verifier (scripts/verify-receipt.mjs) is the source of truth, and
    /// anyone can re-run it against the stored txHash. A future version
    /// can verify via a light client or an oracle; that is out of scope
    /// for this hackathon build.
    function recordSettlement(
        bytes32 mandateDigest,
        bytes32 txHash,
        address payer,
        address payee,
        uint256 amount,
        address token,
        uint256 chainId
    ) external {
        require(mandateDigest != bytes32(0), "mandate digest required");
        require(txHash != bytes32(0), "tx hash required");
        require(payer != address(0) && payee != address(0), "payer/payee required");
        require(amount > 0, "amount must be > 0");
        require(settlements[mandateDigest].txHash == bytes32(0), "mandate already settled");
        require(chainId == 177 || chainId == 133, "HSK mainnet (177) or testnet (133) only");

        settlements[mandateDigest] = Settlement({
            txHash: txHash,
            payer: payer,
            payee: payee,
            amount: amount,
            token: token,
            chainId: chainId,
            settledAt: block.timestamp,
            recorder: msg.sender
        });

        emit SettlementRecorded(mandateDigest, txHash, payer, payee, amount, token, chainId);
    }

    /// @notice Read a settlement receipt by mandate digest.
    function getSettlement(bytes32 mandateDigest) external view returns (Settlement memory) {
        return settlements[mandateDigest];
    }

    /// @notice True once a mandate digest has a recorded settlement.
    function isSettled(bytes32 mandateDigest) external view returns (bool) {
        return settlements[mandateDigest].txHash != bytes32(0);
    }
}
