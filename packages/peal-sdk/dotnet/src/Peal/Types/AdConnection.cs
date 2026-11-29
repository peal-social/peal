using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A member's sign-in to an ad network, through which Peal reads the ad accounts it reaches. Its token is never answered.
/// </summary>
[Serializable]
public record AdConnection : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// Whether the network still takes the sign-in.
    /// </summary>
    [JsonPropertyName("access")]
    public required AdAccess Access { get; set; }

    /// <summary>
    /// When the sign-in was created, in UTC (ISO 8601).
    /// </summary>
    [JsonPropertyName("createdAt")]
    public required DateTime CreatedAt { get; set; }

    /// <summary>
    /// When the network said the sign-in ends, in UTC (ISO 8601); null when it gave no end.
    /// </summary>
    [JsonPropertyName("expiresAt")]
    public DateTime? ExpiresAt { get; set; }

    /// <summary>
    /// The user id of the member who signed in; null once their account is closed.
    /// </summary>
    [JsonPropertyName("grantedBy")]
    public string? GrantedBy { get; set; }

    /// <summary>
    /// The sign-in's id.
    /// </summary>
    [JsonPropertyName("id")]
    public required string Id { get; set; }

    /// <summary>
    /// Whether the person allowed what making and running ads takes, on a server that offers spending. Always false on Google Ads, which Peal only reads.
    /// </summary>
    [JsonPropertyName("maySpend")]
    public required bool MaySpend { get; set; }

    /// <summary>
    /// The ad network signed in to.
    /// </summary>
    [JsonPropertyName("network")]
    public required AdNetwork Network { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
